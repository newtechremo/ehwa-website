/**
 * 채널톡 상담 통계를 로컬 원본에서 직접 산출한다.
 *
 * Open API 에는 통계 엔드포인트가 없다(`/user-chats/statistics` 는 chat id 로 해석된다).
 * 구독을 해지하면 데스크 [데이터 센터] 의 통계도 함께 접근이 끊기므로, 해지 전에
 * 보존해야 할 수치를 이미 받아둔 622건 원문에서 재구성한다.
 *
 * 실행: npm run ct:stats
 */
import { readFileSync, writeFileSync } from "node:fs"
import { dayInSeoul } from "../lib/chatbot/runtime"

const E = "docs/chatbot-assets/channeltalk-export"
type Row = {
  id?: string
  createdAt?: number
  personType?: string
  plainText?: string
  state?: string
  exportState?: string
}

const chats: Row[] = JSON.parse(readFileSync(`${E}/user-chats.json`, "utf8"))
const messages: Record<string, Row[]> = JSON.parse(readFileSync(`${E}/messages.json`, "utf8"))
const meta: Record<string, unknown[]> = JSON.parse(readFileSync(`${E}/channel-metadata.json`, "utf8"))

const BUTTONS = new Set(["질문하기","처음으로","지원 범위","이용 대상","신청 방법","비용안내","비용 안내",
  "운영 시간 & 위치","이전으로","온라인 신청서","카카오톡 상담","전화","이메일","병원 방문",
  "다른 방법으로 신청","신청서 작성하기"])

const all = Object.values(messages).flat()
const byDay = new Map<string, { chats: number; user: number; bot: number }>()
const bucket = (day: string) => {
  if (!byDay.has(day)) byDay.set(day, { chats: 0, user: 0, bot: 0 })
  return byDay.get(day)!
}
for (const c of chats) if (typeof c.createdAt === "number") bucket(dayInSeoul(new Date(c.createdAt))).chats += 1
for (const m of all) {
  if (typeof m.createdAt !== "number") continue
  const b = bucket(dayInSeoul(new Date(m.createdAt)))
  if (m.personType === "user") b.user += 1
  else b.bot += 1
}

const userMsgs = all.filter((m) => m.personType === "user")
const freeText = userMsgs.filter((m) => {
  const t = (m.plainText ?? "").trim()
  return t && !BUTTONS.has(t)
})
const buttonClicks = userMsgs.length - freeText.length

/** 사용자 발화 → 다음 봇 응답까지의 지연 (상담 응답시간 대용) */
const latencies: number[] = []
for (const rows of Object.values(messages)) {
  for (let i = 0; i < rows.length; i += 1) {
    if (rows[i].personType !== "user") continue
    const next = rows.slice(i + 1).find((r) => r.personType !== "user")
    if (next && typeof next.createdAt === "number" && typeof rows[i].createdAt === "number") {
      latencies.push(next.createdAt - rows[i].createdAt)
    }
  }
}
latencies.sort((a, b) => a - b)
const pct = (p: number) => latencies.length ? latencies[Math.min(latencies.length - 1, Math.floor(latencies.length * p))] : 0

const days = [...byDay.entries()].sort(([a], [b]) => a.localeCompare(b))
const stats = {
  generatedAt: new Date().toISOString(),
  source: `${E} (Open API 전량 수집분)`,
  period: { first: days[0]?.[0] ?? null, last: days.at(-1)?.[0] ?? null, activeDays: days.length },
  totals: {
    chats: chats.length,
    messages: all.length,
    userMessages: userMsgs.length,
    botMessages: all.length - userMsgs.length,
    freeTextQuestions: freeText.length,
    buttonClicks,
    users: (meta.users ?? []).length,
    managers: (meta.channel_managers ?? []).length,
    bots: (meta.channel_bots ?? []).length,
  },
  chatStates: chats.reduce((acc: Record<string, number>, c) => {
    const key = c.exportState ?? c.state ?? "unknown"
    acc[key] = (acc[key] ?? 0) + 1
    return acc
  }, {}),
  botResponseMs: { p50: pct(0.5), p95: pct(0.95), max: latencies.at(-1) ?? 0, samples: latencies.length },
  daily: days.map(([day, v]) => ({ day, ...v })),
}

writeFileSync(`${E}/statistics.json`, JSON.stringify(stats, null, 2))
console.log(JSON.stringify({ ...stats, daily: `${stats.daily.length} days` }, null, 2))
