"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import { Plus, Search } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import type { FaqRecord } from "@/lib/chatbot/faq-store"

// 서버 검증(lib/chatbot/faq-store.ts FAQ_LIMITS)과 같은 값
const MAX_QUESTION = 200
const MAX_ANSWER = 4000
const MAX_CATEGORY = 50

type Draft = {
  id: string | null
  updatedAt?: string
  question: string
  similar: string
  answer: string
  category: string
  published: boolean
}

const emptyDraft: Draft = { id: null, question: "", similar: "", answer: "", category: "", published: true }

function toBody(f: FaqRecord, published = f.published) {
  return {
    id: f.id,
    question: f.questions[0] ?? "",
    similarQuestions: f.questions.slice(1),
    answer: f.answer,
    category: f.category,
    published,
    updatedAt: f.updatedAt,
  }
}

async function readError(res: Response, fallback: string): Promise<string> {
  const data = await res.json().catch(() => null)
  return typeof data?.error === "string" ? data.error : fallback
}

export default function FaqsPage() {
  const [faqs, setFaqs] = useState<FaqRecord[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [search, setSearch] = useState("")
  const [rowError, setRowError] = useState<string | null>(null)
  const [pendingId, setPendingId] = useState<string | null>(null)

  const [draft, setDraft] = useState<Draft | null>(null)
  const [saving, setSaving] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setLoadError(null)
    try {
      const res = await fetch("/api/admin/faqs", { cache: "no-store" })
      if (!res.ok) throw new Error(await readError(res, "FAQ 목록을 불러오지 못했습니다."))
      const data = await res.json()
      setFaqs(data.faqs as FaqRecord[])
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : "FAQ 목록을 불러오지 못했습니다.")
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- 마운트 시 목록 최초 조회
    load()
  }, [load])

  const categories = useMemo(() => Array.from(new Set(faqs.map((f) => f.category))).sort(), [faqs])

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return faqs
    return faqs.filter(
      (f) =>
        f.category.toLowerCase().includes(q) ||
        f.answer.toLowerCase().includes(q) ||
        f.questions.some((x) => x.toLowerCase().includes(q)),
    )
  }, [faqs, search])

  const openCreate = () => {
    setFormError(null)
    setDraft({ ...emptyDraft })
  }

  const openEdit = (f: FaqRecord) => {
    setFormError(null)
    setDraft({
      id: f.id,
      updatedAt: f.updatedAt,
      question: f.questions[0] ?? "",
      similar: f.questions.slice(1).join("\n"),
      answer: f.answer,
      category: f.category,
      published: f.published,
    })
  }

  const save = async () => {
    if (!draft) return
    setSaving(true)
    setFormError(null)
    try {
      const body = {
        ...(draft.id ? { id: draft.id, updatedAt: draft.updatedAt } : {}),
        question: draft.question,
        similarQuestions: draft.similar.split("\n"),
        answer: draft.answer,
        category: draft.category,
        published: draft.published,
      }
      const res = await fetch("/api/admin/faqs", {
        method: draft.id ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      })
      if (!res.ok) throw new Error(await readError(res, "저장하지 못했습니다. 잠시 후 다시 시도해 주세요."))
      const data = await res.json()
      const saved = data.faq as FaqRecord
      setFaqs((prev) => (draft.id ? prev.map((f) => (f.id === saved.id ? saved : f)) : [...prev, saved]))
      setDraft(null)
    } catch (e) {
      setFormError(e instanceof Error ? e.message : "저장하지 못했습니다. 잠시 후 다시 시도해 주세요.")
    } finally {
      setSaving(false)
    }
  }

  const togglePublished = async (f: FaqRecord, next: boolean) => {
    setRowError(null)
    setPendingId(f.id)
    // 낙관적으로 바꾸되, 저장에 실패하면 원래 값으로 되돌린다
    setFaqs((prev) => prev.map((x) => (x.id === f.id ? { ...x, published: next } : x)))
    try {
      const res = await fetch("/api/admin/faqs", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(toBody(f, next)),
      })
      if (!res.ok) throw new Error(await readError(res, "게시 여부를 저장하지 못했습니다."))
      const saved = (await res.json()).faq as FaqRecord
      setFaqs((prev) => prev.map((x) => (x.id === saved.id ? saved : x)))
    } catch (e) {
      setFaqs((prev) => prev.map((x) => (x.id === f.id ? { ...x, published: f.published } : x)))
      setRowError(`"${f.questions[0]}" ${e instanceof Error ? e.message : "게시 여부를 저장하지 못했습니다."}`)
    } finally {
      setPendingId(null)
    }
  }

  const set = (patch: Partial<Draft>) => setDraft((d) => (d ? { ...d, ...patch } : d))

  return (
    <div className="p-8">
      <div className="max-w-7xl mx-auto">
        <div className="flex items-center justify-between mb-2">
          <div>
            <h1 className="text-3xl font-bold text-foreground">FAQ 관리</h1>
            <p className="text-muted-foreground mt-1">
              챗봇이 답하는 FAQ를 수정합니다. 저장하면 챗봇 답변에 바로 반영됩니다.
            </p>
          </div>
          <Button className="gap-2" onClick={openCreate}>
            <Plus className="h-4 w-4" />
            FAQ 등록
          </Button>
        </div>

        <div className="relative my-6">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" aria-hidden="true" />
          <Input
            aria-label="FAQ 검색"
            placeholder="질문·답변·카테고리 검색"
            className="pl-9"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>

        {loadError && (
          <div role="alert" className="mb-4 flex items-center justify-between gap-4 rounded-lg border border-destructive/40 bg-destructive/10 p-4 text-sm text-destructive">
            <span>{loadError}</span>
            <Button variant="outline" size="sm" onClick={load}>
              다시 시도
            </Button>
          </div>
        )}
        {rowError && (
          <div role="alert" className="mb-4 rounded-lg border border-destructive/40 bg-destructive/10 p-4 text-sm text-destructive">
            {rowError}
          </div>
        )}

        <div className="border rounded-lg bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>질문</TableHead>
                <TableHead className="w-[160px]">카테고리</TableHead>
                <TableHead className="w-[100px]">게시 여부</TableHead>
                <TableHead className="w-[180px]">수정일</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading ? (
                <TableRow>
                  <TableCell colSpan={4} className="text-center text-muted-foreground py-8">
                    불러오는 중...
                  </TableCell>
                </TableRow>
              ) : loadError ? (
                <TableRow>
                  <TableCell colSpan={4} className="text-center text-muted-foreground py-8">
                    목록을 불러오지 못했습니다.
                  </TableCell>
                </TableRow>
              ) : filtered.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={4} className="text-center text-muted-foreground py-8">
                    {faqs.length === 0 ? "등록된 FAQ가 없습니다." : "검색 결과가 없습니다."}
                  </TableCell>
                </TableRow>
              ) : (
                filtered.map((f) => (
                  <TableRow key={f.id}>
                    <TableCell className="font-medium whitespace-normal">
                      <button
                        type="button"
                        onClick={() => openEdit(f)}
                        className="text-left hover:text-primary hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring rounded-sm"
                      >
                        {f.questions[0]}
                      </button>
                    </TableCell>
                    <TableCell className="text-muted-foreground">{f.category}</TableCell>
                    <TableCell>
                      <Switch
                        checked={f.published}
                        disabled={pendingId === f.id}
                        aria-label={`${f.questions[0]} 게시 여부`}
                        onCheckedChange={(v) => togglePublished(f, v)}
                      />
                    </TableCell>
                    <TableCell className="text-muted-foreground">{new Date(f.updatedAt).toLocaleString("ko-KR")}</TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </div>
      </div>

      <Dialog open={draft !== null} onOpenChange={(open) => !open && !saving && setDraft(null)}>
        <DialogContent className="sm:max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{draft?.id ? "FAQ 수정" : "FAQ 등록"}</DialogTitle>
            <DialogDescription>
              저장하면 챗봇 답변에 바로 반영됩니다. 주차·위치처럼 여러 안내에 함께 나오는 내용을 바꿀 때는 리모에도
              알려 주세요. AI가 참고하는 다른 문서도 함께 고쳐야 합니다.
            </DialogDescription>
          </DialogHeader>
          {draft && (
            <form
              className="space-y-4"
              onSubmit={(e) => {
                e.preventDefault()
                save()
              }}
            >
              <div className="space-y-2">
                <Label htmlFor="faq-question">질문</Label>
                <Input
                  id="faq-question"
                  required
                  maxLength={MAX_QUESTION}
                  value={draft.question}
                  onChange={(e) => set({ question: e.target.value })}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="faq-similar">유사 질문 (선택, 한 줄에 하나)</Label>
                <Textarea
                  id="faq-similar"
                  rows={4}
                  value={draft.similar}
                  onChange={(e) => set({ similar: e.target.value })}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="faq-answer">답변</Label>
                <Textarea
                  id="faq-answer"
                  required
                  rows={8}
                  maxLength={MAX_ANSWER}
                  value={draft.answer}
                  onChange={(e) => set({ answer: e.target.value })}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="faq-category">카테고리</Label>
                <Input
                  id="faq-category"
                  required
                  list="faq-categories"
                  maxLength={MAX_CATEGORY}
                  value={draft.category}
                  onChange={(e) => set({ category: e.target.value })}
                />
                <datalist id="faq-categories">
                  {categories.map((c) => (
                    <option key={c} value={c} />
                  ))}
                </datalist>
              </div>
              <div className="flex items-center gap-3">
                <Switch
                  id="faq-published"
                  checked={draft.published}
                  onCheckedChange={(v) => set({ published: v })}
                />
                <Label htmlFor="faq-published">게시 (끄면 챗봇이 이 FAQ로 답하지 않습니다)</Label>
              </div>
              {formError && (
                <div role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
                  {formError}
                </div>
              )}
              <DialogFooter>
                <Button type="button" variant="outline" disabled={saving} onClick={() => setDraft(null)}>
                  취소
                </Button>
                <Button type="submit" disabled={saving}>
                  {saving ? "저장 중..." : "저장"}
                </Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </div>
  )
}
