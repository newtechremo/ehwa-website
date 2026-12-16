import { createGoogleGenerativeAI } from "@ai-sdk/google"
import { createOpenAI, type OpenAILanguageModelResponsesOptions } from "@ai-sdk/openai"
import type { EmbeddingModel, LanguageModel } from "ai"

/**
 * 챗봇이 쓸 LLM을 결정한다.
 *
 * 제공자를 코드에 고정하지 않는다. 환경변수만 바꿔 갈아탈 수 있어야
 * "임시 키 → 정식 키 → AI Gateway" 전환이 배포 설정 변경으로 끝난다.
 *
 *   CHATBOT_MODEL                   모델 식별자. 접두사가 제공자를 정한다
 *                                   "openai/gpt-6-luna"             → OPENAI_API_KEY
 *                                   "google/gemini-3.5-flash-lite"  → GOOGLE_GENERATIVE_AI_API_KEY
 *   (해당 키가 없으면)               Vercel AI Gateway 경유 — 배포 환경에서는 OIDC로 자동 인증
 */

/**
 * OpenAI 호출 옵션.
 *  - reasoningEffort none: 기본값(medium)은 추론 토큰이 maxOutputTokens(700)를 먼저 써서
 *    빈 답변이 나올 수 있고, temperature 0 도 none 에서만 허용된다.
 *  - store false: Responses API 는 기본으로 대화를 저장한다. 원문 비저장 방침과 어긋난다.
 */
const OPENAI_OPTIONS = {
  openai: { reasoningEffort: "none", store: false } satisfies OpenAILanguageModelResponsesOptions,
}

export type ModelChoice = {
  model: LanguageModel
  /** 진단·로그용 */
  provider: "google-direct" | "openai-direct" | "ai-gateway"
  id: string
  providerOptions?: typeof OPENAI_OPTIONS
}

export function resolveModel(): ModelChoice | null {
  const id = process.env.CHATBOT_MODEL?.trim()
  if (!id) return null

  if (id.startsWith("openai/")) {
    const openaiKey = process.env.OPENAI_API_KEY?.trim()
    const name = id.slice("openai/".length)
    if (!openaiKey) {
      return { model: id as unknown as LanguageModel, provider: "ai-gateway", id, providerOptions: OPENAI_OPTIONS }
    }
    // gpt-6-luna 를 아는 @ai-sdk/openai 는 ai 패키지보다 새 provider 타입(JSON 배열이 readonly)을 쓴다.
    // 런타임 규격(LanguageModelV4)은 같다. ai 를 올리면 이 캐스팅은 지울 수 있다.
    const model = createOpenAI({ apiKey: openaiKey })(name) as unknown as LanguageModel
    return { model, provider: "openai-direct", id: name, providerOptions: OPENAI_OPTIONS }
  }

  const googleKey = process.env.GOOGLE_GENERATIVE_AI_API_KEY?.trim()
  if (googleKey) {
    // AI Gateway 표기("google/xxx")와 Google 직접 표기("xxx")를 모두 받는다
    const name = id.replace(/^google\//, "")
    const google = createGoogleGenerativeAI({ apiKey: googleKey })
    return { model: google(name), provider: "google-direct", id: name }
  }

  // 문자열을 그대로 넘기면 AI SDK가 Gateway로 라우팅한다
  return { model: id as unknown as LanguageModel, provider: "ai-gateway", id }
}

/** kb_chunks.embedding 이 vector(768) 이므로 어느 제공자든 768차원으로 받는다 */
const EMBEDDING_DIMENSIONS = 768

/**
 * 임베딩 모델 (예: "openai/text-embedding-3-small", "gemini-embedding-001").
 *
 * 모델마다 벡터 공간이 달라 서로 비교할 수 없다. 이 값을 바꾸면 반드시 같은 값으로
 * `npm run kb:ingest` 를 다시 돌려야 한다. 안 돌리면 오류 없이 엉뚱한 문서를 찾는다.
 */
export function resolveEmbeddingModel(): EmbeddingModel | null {
  const id = process.env.CHATBOT_EMBEDDING_MODEL?.trim()
  if (!id) return null
  if (id.startsWith("openai/")) {
    const apiKey = process.env.OPENAI_API_KEY?.trim()
    if (!apiKey) return null
    return createOpenAI({ apiKey }).embedding(id.slice("openai/".length)) as unknown as EmbeddingModel
  }
  const apiKey = process.env.GOOGLE_GENERATIVE_AI_API_KEY?.trim()
  if (!apiKey) return null
  const google = createGoogleGenerativeAI({ apiKey })
  return google.embedding(id.replace(/^google\//, ""))
}

/** 자기 제공자 항목만 읽으므로 둘을 함께 넘겨도 된다 */
export function embeddingOptions(taskType: "RETRIEVAL_QUERY" | "RETRIEVAL_DOCUMENT") {
  return {
    google: { outputDimensionality: EMBEDDING_DIMENSIONS, taskType },
    openai: { dimensions: EMBEDDING_DIMENSIONS },
  }
}

export function providerErrorCode(error: unknown): string {
  const value = error as { statusCode?: unknown; code?: unknown; name?: unknown }
  return String(value?.statusCode ?? value?.code ?? value?.name ?? "unknown").slice(0, 64)
}
