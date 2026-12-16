"use client"

import type React from "react"

declare global {
  interface Window {
    ChannelIO?: (command: string, ...args: unknown[]) => void
  }
}

import { FileText, Star, LogOut, MessageCircleQuestion } from "lucide-react"
import Link from "next/link"
import { usePathname, useRouter } from "next/navigation"
import { useEffect, useState } from "react"
import { Button } from "@/components/ui/button"

export default function AdminLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const pathname = usePathname()
  const router = useRouter()
  const [isAuthenticated, setIsAuthenticated] = useState(false)
  const [sessionChecked, setSessionChecked] = useState(false)

  // 로그인 페이지는 레이아웃 적용 안함
  const isLoginPage = pathname === "/admin/login"

  // 관리자 페이지에서 채널톡 숨기기
  useEffect(() => {
    const hideChannelTalk = () => {
      if (typeof window !== "undefined" && window.ChannelIO) {
        window.ChannelIO("hideChannelButton")
      }
    }
    hideChannelTalk()
    // ChannelIO가 늦게 로드될 수 있으므로 재시도
    const timer = setTimeout(hideChannelTalk, 1000)
    return () => {
      clearTimeout(timer)
      // 관리자 페이지를 벗어날 때 다시 표시
      if (typeof window !== "undefined" && window.ChannelIO) {
        window.ChannelIO("showChannelButton")
      }
    }
  }, [])

  // 로그인 페이지는 세션 확인이 필요 없다. effect 에서 상태를 덮어쓰는 대신 파생값으로 둔다.
  const isLoading = !isLoginPage && !sessionChecked

  useEffect(() => {
    if (isLoginPage) return

    // 서버에 세션 유효성을 확인한다 (localStorage 플래그는 신뢰하지 않는다)
    let cancelled = false
    ;(async () => {
      try {
        const res = await fetch("/api/admin/session", { cache: "no-store" })
        const data = await res.json().catch(() => ({}))
        if (cancelled) return
        if (data?.authenticated) setIsAuthenticated(true)
        else router.push("/admin/login")
      } catch {
        if (!cancelled) router.push("/admin/login")
      } finally {
        if (!cancelled) setSessionChecked(true)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [router, isLoginPage])

  const menuItems = [
    {
      title: "사업 소식",
      icon: FileText,
      href: "/admin/posts",
      active: pathname?.startsWith("/admin/posts"),
    },
    {
      title: "주요 소식 설정",
      icon: Star,
      href: "/admin/featured",
      active: pathname === "/admin/featured",
    },
    {
      title: "FAQ 관리",
      icon: MessageCircleQuestion,
      href: "/admin/faqs",
      active: pathname?.startsWith("/admin/faqs"),
    },
  ]

  const handleLogout = async () => {
    try {
      await fetch("/api/admin/logout", { method: "POST" })
    } catch {
      /* 쿠키 삭제 실패해도 로그인 화면으로 보낸다 */
    }
    localStorage.removeItem("isAuthenticated") // 구버전 잔여 플래그 정리
    router.push("/admin/login")
    router.refresh()
  }

  // 로그인 페이지는 레이아웃 없이 렌더링
  if (isLoginPage) {
    return <>{children}</>
  }

  if (isLoading || !isAuthenticated) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <div className="text-muted-foreground">로딩 중...</div>
      </div>
    )
  }

  return (
    <div className="flex min-h-screen bg-background">
      {/* Sidebar */}
      <aside className="w-64 border-r bg-card flex flex-col">
        <div className="p-6">
          <h1 className="text-lg font-semibold text-foreground leading-tight">이대목동병원 장애인 이용편의 지원센터</h1>
          <p className="text-sm text-muted-foreground mt-1">관리자 페이지</p>
        </div>

        <nav className="px-3 flex-1">
          {menuItems.map((item) => {
            const Icon = item.icon
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`flex items-center gap-3 px-3 py-2 rounded-lg mb-1 transition-colors ${
                  item.active ? "bg-primary text-primary-foreground" : "text-foreground hover:bg-muted"
                }`}
              >
                <Icon className="h-5 w-5" />
                <span className="font-medium">{item.title}</span>
              </Link>
            )
          })}
        </nav>

        <div className="p-3 border-t">
          <Button variant="outline" className="w-full justify-start gap-3 bg-transparent" onClick={handleLogout}>
            <LogOut className="h-5 w-5" />
            <span>로그아웃</span>
          </Button>
        </div>
      </aside>

      {/* Main Content */}
      <main className="flex-1">{children}</main>
    </div>
  )
}
