import { NextResponse } from "next/server"
import { isAuthConfigured, isAuthenticated } from "@/lib/auth"
import { createFaq, listFaqs, updateFaq, validateFaqInput } from "@/lib/chatbot/faq-store"

export const dynamic = "force-dynamic"
export const runtime = "nodejs"
export const preferredRegion = "icn1"

/** 읽기·쓰기 모두 관리자 세션이 있어야 한다 (비게시 FAQ 원문도 노출하지 않는다) */
function denyIfUnauthorized(request: Request) {
  if (!isAuthConfigured()) {
    return NextResponse.json(
      { success: false, error: "서버에 관리자 인증이 설정되지 않았습니다." },
      { status: 503 },
    )
  }
  if (!isAuthenticated(request)) {
    return NextResponse.json({ success: false, error: "인증이 필요합니다." }, { status: 401 })
  }
  return null
}

const serverError = (message: string, error: unknown) => {
  console.error(message, error instanceof Error ? error.message : "unknown")
  return NextResponse.json({ success: false, error: message }, { status: 500 })
}

async function readJson(request: Request): Promise<unknown> {
  try {
    return await request.json()
  } catch {
    return null
  }
}

export async function GET(request: Request) {
  const denied = denyIfUnauthorized(request)
  if (denied) return denied
  try {
    return NextResponse.json({ success: true, faqs: await listFaqs() })
  } catch (error) {
    return serverError("FAQ 목록을 불러오지 못했습니다.", error)
  }
}

export async function POST(request: Request) {
  const denied = denyIfUnauthorized(request)
  if (denied) return denied
  const parsed = validateFaqInput(await readJson(request))
  if (!parsed.ok) return NextResponse.json({ success: false, error: parsed.error }, { status: 400 })
  try {
    return NextResponse.json({ success: true, faq: await createFaq(parsed.value) }, { status: 201 })
  } catch (error) {
    return serverError("FAQ를 저장하지 못했습니다.", error)
  }
}

export async function PUT(request: Request) {
  const denied = denyIfUnauthorized(request)
  if (denied) return denied
  const body = await readJson(request)
  const id = typeof (body as { id?: unknown } | null)?.id === "string" ? (body as { id: string }).id.trim() : ""
  if (!id) return NextResponse.json({ success: false, error: "수정할 FAQ를 지정해 주세요." }, { status: 400 })
  const parsed = validateFaqInput(body)
  if (!parsed.ok) return NextResponse.json({ success: false, error: parsed.error }, { status: 400 })
  try {
    const updatedAt = (body as { updatedAt?: unknown }).updatedAt
    const faq = await updateFaq(id, parsed.value, typeof updatedAt === "string" ? updatedAt : undefined)
    if (faq === "conflict") {
      return NextResponse.json(
        { success: false, error: "다른 곳에서 먼저 수정된 FAQ입니다. 새로고침한 뒤 다시 수정해 주세요." },
        { status: 409 },
      )
    }
    if (!faq) return NextResponse.json({ success: false, error: "FAQ를 찾을 수 없습니다." }, { status: 404 })
    return NextResponse.json({ success: true, faq })
  } catch (error) {
    return serverError("FAQ를 저장하지 못했습니다.", error)
  }
}
