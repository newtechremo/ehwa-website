// GENERATED_FAQS → supabase/migrations/20261216100000_chatbot_faqs.sql 생성.
// 문구를 사람 손으로 옮기지 않고 코드에서 그대로 뽑아 인용 오류를 막는다.
// 실행: npx tsx scripts/build-faq-seed.mts
import { readdirSync, writeFileSync } from "node:fs"
import { GENERATED_FAQS } from "../lib/chatbot/faqs.generated"

const KB_DIR = "docs/chatbot-assets/kb_md"
const OUT = "supabase/migrations/20261216100000_chatbot_faqs.sql"

// KB 파일명 "NN_<카테고리>_<주제>.md" 의 카테고리를 정규화한 표기
const CATEGORY_BY_RAW: Record<string, string> = {
  "챗봇 기능 문의": "챗봇 기능 문의",
  "편의지원사업": "편의지원사업",
  "서비스 제공 범위": "서비스 제공 범위",
  "이동  동행 지원": "이동·동행 지원",
  "의사소통 지원": "의사소통 지원",
  "행정 지원": "행정 지원",
  "세부 운영 정책": "세부 운영 정책",
  "주차접근성": "주차·접근성",
  "내부 시설 정보": "내부 시설 정보",
}

const files = readdirSync(KB_DIR)
function categoryOf(id: string): string {
  const n = Number(id.replace("faq-", ""))
  // faq-44 는 KB 번호(44=병원 일반)와 대응하지 않는다
  if (n === 44) return "편의지원사업"
  const prefix = String(n).padStart(2, "0") + "_"
  const file = files.find((f) => f.startsWith(prefix))
  const raw = file?.slice(prefix.length).split("_")[0]
  const cat = raw ? CATEGORY_BY_RAW[raw] : undefined
  if (!cat) throw new Error(`카테고리를 찾을 수 없음: ${id} (${file})`)
  return cat
}

const q = (s: string) => `'${s.replace(/'/g, "''")}'`
const arr = (a: string[]) => `array[${a.map(q).join(", ")}]::text[]`

const rows = GENERATED_FAQS.map((f, i) => {
  const actions = f.actionIds?.length ? arr(f.actionIds) : "null"
  return `  (${q(f.id)}, ${q(categoryOf(f.id))}, ${arr(f.questions)}, ${q(f.answer)}, ${actions}, true, ${(i + 1) * 10})`
})

const sql = `-- 챗봇 FAQ 운영 관리 (관리자 "FAQ 관리")
--
-- 운영자가 수정한 답변이 챗봇 응답에 즉시 반영되도록 FAQ를 DB로 옮긴다.
-- 서버(service_role)만 접근한다: RLS 활성 + 정책 없음 + anon/authenticated 권한 회수.
-- 추가 전용·멱등: 시드는 on conflict do nothing 이라 다시 적용해도 운영자 수정본을 덮지 않는다.
-- 시드 생성: npx tsx scripts/build-faq-seed.mts (lib/chatbot/faqs.generated.ts 에서 추출)

create table if not exists chatbot_faqs (
  id          text primary key,
  category    text not null,
  questions   text[] not null check (cardinality(questions) >= 1),
  answer      text not null,
  action_ids  text[],
  published   boolean not null default true,
  sort_order  integer not null default 0,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create index if not exists chatbot_faqs_sort_idx on chatbot_faqs (sort_order, id);

alter table chatbot_faqs enable row level security;
revoke all on chatbot_faqs from anon, authenticated;
grant all on chatbot_faqs to service_role;

insert into chatbot_faqs (id, category, questions, answer, action_ids, published, sort_order) values
${rows.join(",\n")}
on conflict (id) do nothing;
`
writeFileSync(OUT, sql)
console.log(`wrote ${OUT} (${rows.length} rows)`)
