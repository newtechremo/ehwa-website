// FAQ 관리 회귀: 엔진 주입, DB 장애 폴백, (로컬 Supabase) 생성·수정·검증 왕복.
// 실행: npm run test:faq  (로컬 Supabase 필요 — npm run db:start)
import "./load-env.mts"
import assert from "node:assert/strict"
import { createServer } from "node:http"

// Node 20 에는 WebSocket 이 없어 supabase-js 가 클라이언트 생성 시 던진다(Realtime 은 쓰지 않는다).
// Node 22+ 에서는 이 줄이 아무 일도 하지 않는다.
globalThis.WebSocket ??= class {} as unknown as typeof WebSocket

const { matchFaq, routeFreeText } = await import("../lib/chatbot/engine")
const store = await import("../lib/chatbot/faq-store")
const { FAQS } = await import("../lib/chatbot/content")
const { GENERATED_FAQS } = await import("../lib/chatbot/faqs.generated")

const PARKING_Q = "장애인 주차 구역이 어디인가요?"
const faq37 = FAQS.find((f) => f.id === "faq-37")!
assert.ok(faq37, "faq-37 정적 데이터 필요")

// 1) 엔진은 주입된 목록을 정적 목록보다 우선한다
{
  assert.equal(matchFaq(PARKING_Q)?.faq.id, "faq-37", "기본값은 정적 FAQS")
  const edited = FAQS.map((f) => (f.id === "faq-37" ? { ...f, answer: "수정된 주차 답변" } : f))
  const r = routeFreeText(PARKING_Q, edited)
  assert.equal(r.logKind, "faq_hit")
  assert.equal(r.message.text, "수정된 주차 답변")
}

// 2) 비게시/부재 FAQ 는 매칭되지 않는다
{
  const without = FAQS.filter((f) => f.id !== "faq-37")
  assert.notEqual(matchFaq(PARKING_Q, without)?.faq.id, "faq-37")
  assert.equal(matchFaq(PARKING_Q, [])?.faq, undefined)
  assert.notEqual(routeFreeText(PARKING_Q, []).logKind, "faq_hit")
}

// 3) DB 장애: 즉시 정적 목록으로 폴백하고 30초간 DB 를 건너뛴다
{
  const saved = { url: process.env.NEXT_PUBLIC_SUPABASE_URL, key: process.env.SUPABASE_SERVICE_ROLE_KEY }
  store.resetFaqStoreState()
  process.env.NEXT_PUBLIC_SUPABASE_URL = "http://127.0.0.1:1" // 연결 거부
  const t0 = Date.now()
  const { faqs: list, kbOverrides } = await store.loadChatbotFaqs()
  assert.equal(list, GENERATED_FAQS, "마지막 성공본이 없으면 정적 목록")
  assert.equal(kbOverrides.size, 0)
  assert.ok(Date.now() - t0 < 2_500, `폴백이 느림: ${Date.now() - t0}ms`)
  // 복구된 환경이어도 skip 창 안에서는 DB 를 건드리지 않는다
  process.env.NEXT_PUBLIC_SUPABASE_URL = saved.url
  const t1 = Date.now()
  assert.equal((await store.loadChatbotFaqs()).faqs, GENERATED_FAQS)
  assert.ok(Date.now() - t1 < 50, "skip 창에서는 즉시 반환")
  store.resetFaqStoreState()

  // 응답 없이 붙잡는 DB(일시 중지·네트워크 블랙홀)도 2초 안에 정적 목록으로 넘어간다
  const hang = createServer(() => {})
  await new Promise<void>((resolve) => hang.listen(0, "127.0.0.1", resolve))
  process.env.NEXT_PUBLIC_SUPABASE_URL = `http://127.0.0.1:${(hang.address() as { port: number }).port}`
  const t2 = Date.now()
  assert.equal((await store.loadChatbotFaqs()).faqs, GENERATED_FAQS)
  assert.ok(Date.now() - t2 < 2_800, `타임아웃이 느림: ${Date.now() - t2}ms`)
  hang.closeAllConnections()
  hang.close()
  process.env.NEXT_PUBLIC_SUPABASE_URL = saved.url
  process.env.SUPABASE_SERVICE_ROLE_KEY = saved.key
  store.resetFaqStoreState()
}

// 4) 검증
{
  const ok = { question: " 질문 있어요 ", similarQuestions: [" 유사 질문 하나 ", "", "유사 질문 둘"], answer: " 답 ", category: " 카 ", published: true }
  const v = store.validateFaqInput(ok)
  assert.ok(v.ok)
  if (v.ok) {
    assert.equal(v.value.question, "질문 있어요")
    assert.deepEqual(v.value.similarQuestions, ["유사 질문 하나", "유사 질문 둘"])
    assert.equal(v.value.answer, "답")
    assert.equal(v.value.category, "카")
  }
  const bad = (patch: object) => assert.equal(store.validateFaqInput({ ...ok, ...patch }).ok, false)
  bad({ question: "  " })
  bad({ question: "가".repeat(201) })
  bad({ similarQuestions: Array.from({ length: 21 }, (_, i) => `유사 질문 ${i}번`) })
  bad({ similarQuestions: ["가".repeat(201)] })
  bad({ question: "예약" }) // "예약취소요"까지 가로챈다
  bad({ similarQuestions: ["주차?"] })
  for (const f of GENERATED_FAQS) {
    const [question, ...similarQuestions] = f.questions
    const seed = store.validateFaqInput({ question, similarQuestions, answer: f.answer, category: f.category, published: true })
    assert.ok(seed.ok, `기존 FAQ 는 그대로 저장할 수 있어야 한다: ${f.id}`)
  }
  bad({ answer: "" })
  bad({ answer: "가".repeat(4001) })
  bad({ category: "" })
  bad({ category: "가".repeat(51) })
  bad({ published: "true" })
  assert.equal(store.validateFaqInput(null).ok, false)
}

// 5) 로컬 Supabase 왕복
{
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? ""
  assert.ok(/127\.0\.0\.1|localhost/.test(url), `로컬 Supabase 가 아니면 실행하지 않는다: ${url}`)
  let createdId: string | null = null
  try {
    const input = {
      question: "테스트 전용 질문 로컬왕복검증",
      similarQuestions: ["테스트 전용 유사 질문"],
      answer: "테스트 답변 1",
      category: "테스트",
      published: true,
    }
    const created = await store.createFaq(input)
    createdId = created.id
    assert.match(created.id, /^faq-u-[0-9a-f-]{36}$/)
    assert.deepEqual(created.questions, [input.question, ...input.similarQuestions])

    store.resetFaqStoreState()
    assert.ok((await store.loadChatbotFaqs()).faqs.some((f) => f.id === created.id), "게시 FAQ 가 챗봇 목록에 보인다")

    const updated = await store.updateFaq(created.id, { ...input, answer: "테스트 답변 2", published: false })
    assert.ok(updated && updated !== "conflict")
    assert.equal(updated.answer, "테스트 답변 2")
    assert.ok(updated.updatedAt >= created.updatedAt)
    assert.equal(await store.updateFaq(created.id, input, created.updatedAt), "conflict", "먼저 바뀐 행은 덮어쓰지 않는다")
    const fresh = await store.updateFaq(created.id, { ...input, answer: "테스트 답변 2", published: false }, updated.updatedAt)
    assert.ok(fresh && fresh !== "conflict", "최신 화면에서는 저장된다")
    store.resetFaqStoreState()
    assert.ok(!(await store.loadChatbotFaqs()).faqs.some((f) => f.id === created.id), "비게시는 챗봇 목록에서 빠진다")
    assert.ok((await store.listFaqs()).some((f) => f.id === created.id), "관리자 목록에는 남는다")

    assert.equal(await store.updateFaq("faq-u-does-not-exist", input), null)
  } finally {
    if (createdId) await store.deleteFaqForTest(createdId)
  }
}

// 6) 고치거나 내린 FAQ 는 짝 KB 문서에도 반영된다 (안 그러면 다르게 물었을 때 옛 답이 나온다)
{
  const before = (await store.listFaqs()).find((f) => f.id === "faq-37")!
  const input = {
    question: before.questions[0],
    similarQuestions: before.questions.slice(1),
    answer: before.answer,
    category: before.category,
    published: true,
  }
  const override = async () => {
    store.resetFaqStoreState()
    return (await store.loadChatbotFaqs()).kbOverrides
  }
  try {
    assert.equal((await override()).has(37), false, "원본 그대로면 KB 를 건드리지 않는다")
    await store.updateFaq("faq-37", { ...input, answer: "새 주차 답변" })
    assert.equal((await override()).get(37), "새 주차 답변")
    await store.updateFaq("faq-37", { ...input, published: false })
    assert.equal((await override()).get(37), null)
  } finally {
    await store.updateFaq("faq-37", { ...input, published: before.published })
  }
  assert.equal((await override()).has(37), false)
}

console.log("faq-store: PASS")
