export const GA_MEASUREMENT_ID = "G-FMFRLWXG12"

export const SERVICE_APPLY_URL = "https://walla.my/a/barrierfree_v"
export const KAKAO_CONSULT_URL = "https://pf.kakao.com/_LKhxkn/chat"

/** 같은 이벤트를 화면 위치별로 나눠 보기 위한 구분값 */
type CtaLocation = "hero" | "contact"

declare global {
  interface Window {
    gtag?: (command: "event", eventName: string, params?: Record<string, string>) => void
  }
}

/** GA가 없는 환경(로컬·Preview·차단 확장)에서는 아무 일도 하지 않는다 */
function trackEvent(eventName: string, params: Record<string, string>) {
  if (typeof window === "undefined") return
  window.gtag?.("event", eventName, params)
}

export function openServiceApply(location: CtaLocation) {
  trackEvent("click_service_apply", { cta_location: location, link_url: SERVICE_APPLY_URL })
  window.open(SERVICE_APPLY_URL)
}

export function openKakaoConsult(location: CtaLocation) {
  trackEvent("click_kakao_consult", { cta_location: location, link_url: KAKAO_CONSULT_URL })
  window.open(KAKAO_CONSULT_URL)
}
