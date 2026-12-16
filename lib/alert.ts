/**
 * 운영 장애 알림 (Slack).
 *
 * 2026-12-16: Supabase 정지와 Google 크레딧 소진이 cron 실패로는 매일 드러나 있었는데도
 * 아무도 보지 않아 병원 보고 직전에야 발견됐다. 실패를 사람이 보는 채널로 보낸다.
 *
 *   ALERT_SLACK_BOT_TOKEN   chat:write 권한이 있는 봇 토큰
 *   ALERT_SLACK_CHANNEL_ID  봇이 참여 중인 채널 ID
 * 둘 중 하나라도 없으면 보내지 않고 서버 로그만 남긴다.
 */
export async function sendAlert(text: string): Promise<boolean> {
  const token = process.env.ALERT_SLACK_BOT_TOKEN?.trim()
  const channel = process.env.ALERT_SLACK_CHANNEL_ID?.trim()
  if (!token || !channel) return false
  try {
    const res = await fetch("https://slack.com/api/chat.postMessage", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({ channel, text }),
      signal: AbortSignal.timeout(5000),
    })
    // Slack 은 실패도 HTTP 200 으로 돌려주므로 본문의 ok 를 확인한다
    const data = (await res.json()) as { ok?: boolean; error?: string }
    if (!data.ok) console.error("장애 알림 전송 실패:", data.error)
    return data.ok === true
  } catch (e) {
    console.error("장애 알림 전송 실패:", errorMessage(e))
    return false
  }
}

/** Supabase 오류는 Error 인스턴스가 아니라 일반 객체라 String() 으로는 "[object Object]" 가 된다 */
export function errorMessage(e: unknown): string {
  const message = (e as { message?: unknown } | null)?.message
  return typeof message === "string" && message ? message : String(e)
}
