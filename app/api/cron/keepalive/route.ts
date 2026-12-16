import { NextResponse } from "next/server"
import { generateText } from "ai"
import { createClient } from "@supabase/supabase-js"
import { errorMessage, sendAlert } from "@/lib/alert"
import { providerErrorCode, resolveModel } from "@/lib/chatbot/model"

// Supabase Free 플랜은 7일간 DB 활동이 적으면 프로젝트를 자동 일시정지(pause)한다.
// 메인 페이지(/)는 정적 프리렌더라 DB를 건드리지 않으므로 방문이 있어도 활동으로 잡히지 않는다.
//
// 하루 1회 count 쿼리로는 부족했다(2026-08-19 정지 → 이 cron 추가 → 2026-09~11월 사이 다시 정지).
// 공식 안내는 "매일 몇 건의 요청"이므로 매시간 실제 행을 읽는다. Free 플랜에서 정지를
// 확실히 막는 방법은 아니다. 보장이 필요하면 유료 플랜으로 올려야 한다.
export const dynamic = "force-dynamic"
export const runtime = "nodejs"
export const preferredRegion = "icn1"
export const maxDuration = 60

// 응답 없이 붙잡히면 함수가 강제 종료돼 알림이 나가지 않는다. maxDuration 보다 훨씬 짧게 끊는다
const CHECK_TIMEOUT_MS = 20_000

const TABLES = ["posts", "featured_slots", "kb_documents"] as const

async function checkDb(): Promise<string | null> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) return "Supabase 환경변수 없음"
  try {
    const signal = AbortSignal.timeout(CHECK_TIMEOUT_MS)
    const db = createClient(url, key, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: (input, init) => fetch(input, { ...init, signal }) },
    })
    for (const table of TABLES) {
      const { error } = await db.from(table).select("id").limit(1)
      if (error) throw error
    }
    return null
  } catch (e) {
    return errorMessage(e).slice(0, 200)
  }
}

/**
 * AI 제공자 점검. 크레딧이 소진되면(402) 이용자가 질문하기 전에는 드러나지 않는다.
 * 하루 1회, 출력 몇 토큰짜리라 일일 한도(chatbot_usage)에는 넣지 않는다.
 */
const BILLING_URL = {
  "openai-direct": "https://platform.openai.com/settings/organization/billing",
  "google-direct": "https://aistudio.google.com/billing",
  "ai-gateway": "https://vercel.com/dashboard/ai-gateway",
} as const

async function checkAi(): Promise<string | null> {
  const choice = resolveModel()
  if (!choice) return "CHATBOT_MODEL 미설정"
  try {
    await generateText({
      model: choice.model,
      prompt: "ping",
      maxOutputTokens: 16,
      maxRetries: 0,
      abortSignal: AbortSignal.timeout(CHECK_TIMEOUT_MS),
      providerOptions: choice.providerOptions,
    })
    return null
  } catch (e) {
    // 크레딧 소진은 Google 402, OpenAI 429 로 온다. 429 는 속도 제한일 수도 있어 원문을 함께 남긴다
    return `${choice.id} 오류 ${providerErrorCode(e)} (${errorMessage(e).slice(0, 120)})\n  → 크레딧 확인: ${BILLING_URL[choice.provider]}`
  }
}

export async function GET(request: Request) {
  // Vercel Cron은 CRON_SECRET이 설정돼 있으면 Authorization 헤더를 자동으로 붙인다.
  // 시크릿이 없는 배포에서는 실행 자체를 거부한다. "없으면 누구나 호출 가능"이던
  // 이전 동작은 설정 누락 한 번으로 공개 엔드포인트가 되는 구조였다.
  const secret = process.env.CRON_SECRET
  if (!secret) {
    return NextResponse.json({ error: "CRON_SECRET 미설정" }, { status: 503 })
  }
  if (request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  // ?full=1 은 배포·충전 직후 수동 점검용. 시각과 무관하게 AI 점검과 알림까지 실행한다.
  const full = new URL(request.url).searchParams.get("full") === "1"
  const hour = new Date().getUTCHours()
  const runAi = full || hour === 0 // 09시(KST)
  // 장애가 길어져도 채널을 도배하지 않도록 근무시간 4회(09·12·15·18시 KST)만 알린다
  const notify = full || (hour <= 9 && hour % 3 === 0)

  const [db, ai] = await Promise.all([checkDb(), runAi ? checkAi() : null])
  const problems = [
    ...(db ? [`• DB(Supabase) 응답 없음: ${db}\n  → 게시판·관리자·챗봇 AI 중단. Supabase 대시보드에서 프로젝트 정지 여부를 확인하세요.`] : []),
    ...(ai ? [`• 챗봇 AI 호출 실패: ${ai}`] : []),
  ]
  if (problems.length > 0) console.error("운영 점검 실패:", problems.join(" | "))
  const alerted =
    problems.length > 0 && notify
      ? await sendAlert(`🚨 이대목동 편의지원 사이트(${process.env.VERCEL_ENV ?? "local"}) 장애\n${problems.join("\n")}`)
      : false

  return NextResponse.json(
    {
      ok: problems.length === 0,
      db: db ?? "ok",
      ai: runAi ? (ai ?? "ok") : "skipped",
      alerted,
      at: new Date().toISOString(),
    },
    { status: problems.length === 0 ? 200 : 500 },
  )
}
