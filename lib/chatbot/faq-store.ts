import { createClient, type SupabaseClient } from "@supabase/supabase-js"
import { randomUUID } from "node:crypto"
import { GENERATED_FAQS } from "./faqs.generated"
import { normalize, type KbOverrides } from "./kb"
import type { ChatFaq } from "./types"

/**
 * 운영자가 관리하는 FAQ 저장소 (서버 전용 — 클라이언트 번들에서 import 금지).
 *
 * 챗봇은 매 요청마다 DB를 읽는다. 트래픽이 작고, 운영자가 고친 답변이 즉시 보여야 하기 때문이다.
 * 대신 DB가 멈춰도 FAQ 답변은 즉시 나와야 하므로(운영 DB가 몇 주간 중지된 적이 있다)
 * 조회에는 2초 제한을 두고, 실패하면 마지막 성공 목록 → 정적 목록 순으로 쓰며
 * 30초 동안은 DB를 건너뛴다.
 */

const TABLE = "chatbot_faqs"
const LOAD_TIMEOUT_MS = 2_000
const SKIP_AFTER_FAILURE_MS = 30_000

export const FAQ_LIMITS = {
  question: 200,
  /** 기호·공백을 뺀 길이. "예약"처럼 짧은 낱말은 "예약취소요"까지 가로챈다 */
  questionMin: 5,
  similarMax: 20,
  answer: 4000,
  category: 50,
} as const

export type FaqRecord = {
  id: string
  category: string
  questions: string[]
  answer: string
  actionIds: string[] | null
  published: boolean
  sortOrder: number
  createdAt: string
  updatedAt: string
}

export type FaqInput = {
  question: string
  similarQuestions: string[]
  answer: string
  category: string
  published: boolean
}

type Row = {
  id: string
  category: string
  questions: string[]
  answer: string
  action_ids: string[] | null
  published: boolean
  sort_order: number
  created_at: string
  updated_at: string
}

const COLUMNS = "id, category, questions, answer, action_ids, published, sort_order, created_at, updated_at"

function toRecord(r: Row): FaqRecord {
  return {
    id: r.id,
    category: r.category,
    questions: r.questions,
    answer: r.answer,
    actionIds: r.action_ids,
    published: r.published,
    sortOrder: r.sort_order,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }
}

function credentials() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) throw new Error("Supabase 환경변수(NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY)가 없습니다.")
  return { url, key }
}

const authOptions = { persistSession: false, autoRefreshToken: false }

let adminClient: SupabaseClient | null = null
function admin(): SupabaseClient {
  if (!adminClient) {
    const { url, key } = credentials()
    adminClient = createClient(url, key, { auth: authOptions })
  }
  return adminClient
}

let chatbotClient: SupabaseClient | null = null
/** 응답 지연이 챗봇 전체를 붙잡지 않도록 모든 요청에 2초 abort 를 건다 */
function chatbotDb(): SupabaseClient {
  if (!chatbotClient) {
    const { url, key } = credentials()
    chatbotClient = createClient(url, key, {
      auth: authOptions,
      global: {
        fetch: (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(LOAD_TIMEOUT_MS) }),
      },
    })
  }
  return chatbotClient
}

function toChatFaq(r: Row): ChatFaq {
  return {
    id: r.id,
    category: r.category,
    questions: r.questions,
    answer: r.answer,
    ...(r.action_ids?.length ? { actionIds: r.action_ids } : {}),
  }
}

export type ChatbotFaqs = { faqs: ChatFaq[]; kbOverrides: KbOverrides }

const SEED_ANSWERS = new Map(GENERATED_FAQS.map((faq) => [faq.id, faq.answer.trim()]))
const STATIC_FAQS: ChatbotFaqs = { faqs: GENERATED_FAQS, kbOverrides: new Map() }

/** 배포 때의 원본과 달라진 FAQ 만 짝 KB 문서에 반영한다 (관리자가 새로 만든 FAQ 는 짝이 없다) */
function toKbOverrides(rows: Row[]): KbOverrides {
  const overrides = new Map<number, string | null>()
  for (const row of rows) {
    const seed = SEED_ANSWERS.get(row.id)
    if (seed === undefined) continue
    const seq = Number(row.id.replace("faq-", ""))
    if (!row.published) overrides.set(seq, null)
    else if (row.answer.trim() !== seed) overrides.set(seq, row.answer)
  }
  return overrides
}

let lastGood: ChatbotFaqs | null = null
let skipUntil = 0

/** 테스트에서 인스턴스 상태를 초기화한다 */
export function resetFaqStoreState() {
  lastGood = null
  skipUntil = 0
  chatbotClient = null
  adminClient = null
}

/**
 * 챗봇이 쓸 게시 FAQ 와, 관리자 수정 때문에 바꿔 써야 할 KB 문서. 절대 throw 하지 않는다.
 * 성공한 빈 목록은 정상 값이다(운영자가 전부 비게시했을 수 있다).
 */
export async function loadChatbotFaqs(): Promise<ChatbotFaqs> {
  const now = Date.now()
  if (now < skipUntil) return lastGood ?? STATIC_FAQS
  try {
    const { data, error } = await chatbotDb()
      .from(TABLE)
      .select(COLUMNS)
      .order("sort_order", { ascending: true })
      .order("id", { ascending: true })
      .retry(false) // 기본 재시도(1+2+4초 백오프)는 2초 제한을 무의미하게 만든다
    if (error || !data) throw error ?? new Error("empty response")
    const rows = data as Row[]
    lastGood = { faqs: rows.filter((row) => row.published).map(toChatFaq), kbOverrides: toKbOverrides(rows) }
    return lastGood
  } catch (error) {
    skipUntil = Date.now() + SKIP_AFTER_FAILURE_MS
    console.error("chatbot faq load failed:", (error as { message?: string } | null)?.message ?? "unknown")
    return lastGood ?? STATIC_FAQS
  }
}

// ───────── 관리자 ─────────

export async function listFaqs(): Promise<FaqRecord[]> {
  const { data, error } = await admin()
    .from(TABLE)
    .select(COLUMNS)
    .order("sort_order", { ascending: true })
    .order("id", { ascending: true })
  if (error) throw new Error(error.message)
  return (data as Row[]).map(toRecord)
}

export type FaqValidation = { ok: true; value: FaqInput } | { ok: false; error: string }

/** 입력을 다듬고 검증한다. 오류 문구는 운영자에게 그대로 보인다. */
export function validateFaqInput(body: unknown): FaqValidation {
  const b = (body ?? {}) as Record<string, unknown>
  const str = (v: unknown) => (typeof v === "string" ? v.trim() : "")

  const question = str(b.question)
  if (!question) return { ok: false, error: "질문을 입력해 주세요." }
  if (question.length > FAQ_LIMITS.question) {
    return { ok: false, error: `질문은 ${FAQ_LIMITS.question}자 이하로 입력해 주세요.` }
  }

  const rawSimilar = b.similarQuestions ?? []
  if (!Array.isArray(rawSimilar) || rawSimilar.some((v) => typeof v !== "string")) {
    return { ok: false, error: "유사 질문 형식이 올바르지 않습니다." }
  }
  const similarQuestions = (rawSimilar as string[]).map((v) => v.trim()).filter(Boolean)
  if (similarQuestions.length > FAQ_LIMITS.similarMax) {
    return { ok: false, error: `유사 질문은 ${FAQ_LIMITS.similarMax}개 이하로 입력해 주세요.` }
  }
  if (similarQuestions.some((v) => v.length > FAQ_LIMITS.question)) {
    return { ok: false, error: `유사 질문은 한 줄에 ${FAQ_LIMITS.question}자 이하로 입력해 주세요.` }
  }

  const tooShort = [question, ...similarQuestions].find((v) => normalize(v).length < FAQ_LIMITS.questionMin)
  if (tooShort) {
    return {
      ok: false,
      error: `"${tooShort}"은(는) 너무 짧아 다른 질문까지 이 답변으로 연결됩니다. ${FAQ_LIMITS.questionMin}자 이상의 문장으로 입력해 주세요.`,
    }
  }

  const answer = str(b.answer)
  if (!answer) return { ok: false, error: "답변을 입력해 주세요." }
  if (answer.length > FAQ_LIMITS.answer) {
    return { ok: false, error: `답변은 ${FAQ_LIMITS.answer}자 이하로 입력해 주세요.` }
  }

  const category = str(b.category)
  if (!category) return { ok: false, error: "카테고리를 입력해 주세요." }
  if (category.length > FAQ_LIMITS.category) {
    return { ok: false, error: `카테고리는 ${FAQ_LIMITS.category}자 이하로 입력해 주세요.` }
  }

  if (typeof b.published !== "boolean") return { ok: false, error: "게시 여부가 올바르지 않습니다." }

  return { ok: true, value: { question, similarQuestions, answer, category, published: b.published } }
}

export async function createFaq(input: FaqInput): Promise<FaqRecord> {
  const { data: last, error: lastError } = await admin()
    .from(TABLE)
    .select("sort_order")
    .order("sort_order", { ascending: false })
    .limit(1)
  if (lastError) throw new Error(lastError.message)
  const sortOrder = ((last as { sort_order: number }[] | null)?.[0]?.sort_order ?? 0) + 10

  const { data, error } = await admin()
    .from(TABLE)
    .insert({
      id: `faq-u-${randomUUID()}`,
      category: input.category,
      questions: [input.question, ...input.similarQuestions],
      answer: input.answer,
      published: input.published,
      sort_order: sortOrder,
    })
    .select(COLUMNS)
    .single()
  if (error) throw new Error(error.message)
  return toRecord(data as Row)
}

/**
 * action_ids 는 건드리지 않는다(운영 화면에서 편집하지 않는 값). 없는 id 는 null.
 * expectedUpdatedAt 을 주면 화면을 연 뒤 다른 사람이 고친 행을 덮어쓰지 않고 "conflict" 를 돌려준다.
 */
export async function updateFaq(
  id: string,
  input: FaqInput,
  expectedUpdatedAt?: string,
): Promise<FaqRecord | null | "conflict"> {
  const query = admin()
    .from(TABLE)
    .update({
      category: input.category,
      questions: [input.question, ...input.similarQuestions],
      answer: input.answer,
      published: input.published,
      updated_at: new Date().toISOString(),
    })
    .eq("id", id)
  const { data, error } = await (expectedUpdatedAt ? query.eq("updated_at", expectedUpdatedAt) : query).select(COLUMNS)
  if (error) throw new Error(error.message)
  const row = (data as Row[] | null)?.[0]
  if (row) return toRecord(row)
  if (!expectedUpdatedAt) return null
  const { count, error: countError } = await admin().from(TABLE).select("id", { count: "exact", head: true }).eq("id", id)
  if (countError) throw new Error(countError.message)
  return count ? "conflict" : null
}

/** 테스트 정리용 */
export async function deleteFaqForTest(id: string): Promise<void> {
  const { error } = await admin().from(TABLE).delete().eq("id", id)
  if (error) throw new Error(error.message)
}
