/**
 * 比赛新建 / 编辑共用页（D3/D4）：
 *   /admin/competitions/new          新建草稿：POST /api/admin/competitions（服务端置 draft）
 *   /admin/competitions/:id/edit     编辑：PATCH /api/admin/competitions/:id；发布/下架单独 PATCH {status}
 * 数据来源：管理接口（编辑页自行拉取，刷新可直接进入）；沿用原值逻辑保留（PR #14 复查意见）。
 * 成功反馈全部来自后台真实响应；失败展示可读 message，401 由会话守卫跳登录。
 */
import { useCallback, useEffect, useMemo, useState, type ChangeEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { apiRequest, ApiError } from '@/lib/api'
import { formatBeijingTime, isoFromLocalInput, isoToLocalInputValue } from '@/lib/competition-time'
import type { Competition, CompetitionStatus } from '@/types/competition'
import { useAdminSessionGuard } from './useAdminSession'
import { AdminPageHeader, CompetitionStatusBadge } from './shared'

// 长度上限对齐 C 实现（docs/api.md §2）：标题 120、简介 1000、规则 10000。
const editSchema = z.object({
  title: z
    .string()
    .min(1, '请填写比赛名称')
    .max(120, '比赛名称不能超过 120 字'),
  summary: z
    .string()
    .min(1, '请填写比赛简介')
    .max(1000, '比赛简介不能超过 1000 字'),
  rules: z
    .string()
    .min(1, '请填写比赛规则')
    .max(10000, '比赛规则不能超过 10000 字'),
  registrationDeadline: z
    .string()
    .min(1, '请选择报名截止时间')
    .refine((value) => isoFromLocalInput(value) !== '', '报名截止时间无效，请重新选择'),
})

type EditValues = z.infer<typeof editSchema>

type Notice = { tone: 'success' | 'warning'; text: string }

type LoadState =
  | { phase: 'idle' }
  | { phase: 'loading' }
  | { phase: 'error'; message: string }
  | { phase: 'done'; competition: Competition | null }

const inputClass =
  'w-full border border-border bg-background px-3.5 py-2.5 text-[15px] text-foreground ' +
  'placeholder:text-muted-foreground/60 transition-colors duration-200 ' +
  'focus:border-primary focus:outline-none'
const textareaClass = `${inputClass} min-h-[110px] resize-y leading-relaxed`
const labelClass =
  'mb-2 block font-mono text-[11px] uppercase tracking-[0.16em] text-muted-foreground'

const noticeClass = (tone: Notice['tone']) =>
  tone === 'success'
    ? 'border border-primary/50 bg-primary/5 px-4 py-3 text-[13px] leading-relaxed text-primary'
    : 'border border-accent/50 bg-accent/5 px-4 py-3 text-[13px] leading-relaxed text-accent'

// ── M1 参赛指南配置（开发预览 mock）──────────────────────────────────────────
// 对齐 docs/api.md v0.3 §9「管理员上传或替换比赛指南」：
//   - 指南是比赛级文件，上传走「申请意图 → PUT 原始字节流 → 完成校验并生效」三步；
//   - 无独立「发布」步骤：完成校验通过即原子生效（available:true），失败不影响旧指南；
//   - 只接受 PDF，上限为系统硬上限 300 MiB；校验失败 415，超限 413。
//   - 当前为本地模拟（不发送后台），C 后端就绪后按下方注释三步替换为真实请求，页面结构不变。
//   - 正式环境（import.meta.env.DEV 为 false）不渲染交互，避免「模拟成功」。
type EffectiveGuide = {
  fileId: string
  fileName: string
  size: number // 字节
  updatedAt: string // ISO 8601
}

// 指南单文件硬上限：300 MiB（api.md §9 管理员指南上传）。
const GUIDE_MAX_BYTES = 300 * 1024 * 1024

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`
}

// MOCK：模拟三步上传流（申请意图 → PUT 字节流 → 完成校验并生效）。
// 真实接入（C 后端就绪后替换本函数，页面结构不变）：
//   ① const intent = await apiRequest<{ item: { id; uploadUrl; requiredHeaders; expiresAt } }>(
//        `/admin/v2/competitions/${competitionId}/guide/uploads`,
//        { method: 'POST', body: { originalName: file.name, size: file.size, contentType: 'application/pdf' } })
//   ② await fetch(intent.item.uploadUrl, { method: 'PUT', body: file, headers: intent.item.requiredHeaders })
//      —— 原始字节流，不经 JSON apiRequest
//   ③ const done = await apiRequest<{ item: { available; fileId; fileName; size; updatedAt } }>(
//        `/admin/v2/guide-uploads/${intent.item.id}/complete`, { method: 'POST' })
//      → done.item 即新的当前生效指南（原子切换，无独立发布步骤）。
// 客户端预检：非 PDF → 415；超限 → 413（与 §9.1 错误文案一致）。
async function mockUploadGuide(file: File): Promise<EffectiveGuide> {
  const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name)
  if (!isPdf) {
    throw new ApiError('文件格式或文件内容不符合该类别要求', 415, 'UNSUPPORTED_MEDIA_TYPE')
  }
  if (file.size > GUIDE_MAX_BYTES) {
    throw new ApiError('文件超过该类别允许的大小上限', 413, 'FILE_TOO_LARGE')
  }
  await new Promise((resolve) => setTimeout(resolve, 800)) // 模拟意图 → 传输 → 完成
  return {
    fileId: `mock-guide-${Date.now()}`,
    fileName: file.name,
    size: file.size,
    updatedAt: new Date().toISOString(),
  }
}

/**
 * 指南配置区块（M1，D）：仅编辑模式渲染。
 * 复用本模块的样式常量；上传按钮为 type="button"，不影响比赛表单提交。
 */
function GuideConfigSection({ competitionId }: { competitionId: string }) {
  const [currentGuide, setCurrentGuide] = useState<EffectiveGuide | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const fileInputId = `guide-upload-${competitionId}`

  const handleUpload = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = '' // 允许再次选择同一文件
    if (!file) return
    setBusy(true)
    setError(null)
    try {
      // 完成校验通过即原子生效，旧指南继续可用直至切换；失败保留旧指南并提示。
      setCurrentGuide(await mockUploadGuide(file))
    } catch (cause) {
      setError(cause instanceof ApiError ? cause.message : '上传未完成，请稍后重试。')
    } finally {
      setBusy(false)
    }
  }

  const rowMeta = 'font-mono text-[12px] text-muted-foreground'

  return (
    <div className="mt-10 max-w-[720px] border-t border-border pt-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className={labelClass}>参赛指南（PDF）</p>
        {currentGuide && <span className="tag border-primary/70 text-primary">前台已生效</span>}
      </div>
      <p className="mt-1 text-[13px] leading-relaxed text-muted-foreground">
        上传 PDF 指南，校验通过后立即生效，前台即可在线查看与下载；替换需重新上传，上传期间旧指南照常可用。
      </p>

      {!import.meta.env.DEV ? (
        <p className="mt-4 text-[13px] text-muted-foreground">
          指南配置后台接口尚未接通（M1 开发中），正式环境暂不可上传。
        </p>
      ) : (
        <>
          {error && (
            <p className="mt-4 border border-accent/50 bg-accent/5 px-4 py-3 text-[13px] leading-relaxed text-accent">
              {error}
            </p>
          )}

          {currentGuide && (
            <div className="mt-4 flex items-center justify-between gap-4 border border-border px-4 py-3">
              <div className="min-w-0">
                <p className="truncate text-sm text-foreground">{currentGuide.fileName}</p>
                <p className={rowMeta}>
                  {formatBytes(currentGuide.size)} · 生效 {formatBeijingTime(currentGuide.updatedAt)}
                </p>
              </div>
              <span className="tag border-primary/70 text-primary">已生效</span>
            </div>
          )}

          <div className="mt-4">
            <input id={fileInputId} type="file" accept="application/pdf,.pdf" className="hidden" onChange={handleUpload} />
            <label
              htmlFor={fileInputId}
              className={`btn-outline inline-flex cursor-pointer ${busy ? 'pointer-events-none opacity-50' : ''}`}
            >
              {busy ? '上传中…' : currentGuide ? '替换指南 PDF' : '上传指南 PDF'}
            </label>
          </div>
        </>
      )}
    </div>
  )
}

export default function CompetitionEdit() {
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const isEdit = Boolean(id)
  useAdminSessionGuard()

  const [loadState, setLoadState] = useState<LoadState>(
    isEdit ? { phase: 'loading' } : { phase: 'idle' },
  )
  const [reloadKey, setReloadKey] = useState(0)
  const [notice, setNotice] = useState<Notice | null>(null)
  const [actionPending, setActionPending] = useState(false)

  useEffect(() => {
    if (!id) return
    let cancelled = false
    apiRequest<{ items: Competition[] }>('/admin/competitions')
      .then((response) => {
        if (!cancelled)
          setLoadState({
            phase: 'done',
            competition: response.items.find((item) => item.id === id) ?? null,
          })
      })
      .catch((cause: unknown) => {
        if (!cancelled)
          setLoadState({
            phase: 'error',
            message: cause instanceof ApiError ? cause.message : '请求未完成，请稍后重试。',
          })
      })
    return () => {
      cancelled = true
    }
  }, [id, reloadKey])

  // 重置放在事件处理器；effect 内仅异步请求（react-hooks/set-state-in-effect）
  const retryLoad = useCallback(() => {
    setLoadState({ phase: 'loading' })
    setReloadKey((key) => key + 1)
  }, [])

  /**
   * 编辑数据派生：仅接受与当前 :id 匹配的结果；
   * 拿到旧 id 数据（切换编辑对象瞬间）视为加载中，避免闪现旧表单。
   */
  const competition =
    loadState.phase === 'done' && loadState.competition?.id === id ? loadState.competition : null
  const loading =
    isEdit &&
    (loadState.phase === 'loading' ||
      (loadState.phase === 'done' && loadState.competition !== null && loadState.competition.id !== id))

  /** 编辑模式的原始本地时间串，用于判断「时间未修改」沿用原值（PR #14 复查意见） */
  const initialDeadlineLocal = useMemo(
    () => (competition ? isoToLocalInputValue(competition.registrationDeadline) : ''),
    [competition],
  )

  const defaultValues = useMemo<EditValues>(
    () =>
      competition
        ? {
            title: competition.title,
            summary: competition.summary,
            rules: competition.rules,
            registrationDeadline: isoToLocalInputValue(competition.registrationDeadline),
          }
        : { title: '', summary: '', rules: '', registrationDeadline: '' },
    [competition],
  )

  const {
    register,
    handleSubmit,
    reset,
    getValues,
    formState: { errors, isSubmitting },
  } = useForm<EditValues>({
    resolver: zodResolver(editSchema),
    defaultValues,
  })

  /**
   * 是否存在未保存修改（PR #18 复查意见）：
   * 文本以 trim 后与后台已存版本比较（与保存行为一致），时间与原本地串比较。
   */
  const hasUnsavedChanges = useCallback((): boolean => {
    if (!isEdit || !competition) return false
    const values = getValues()
    return (
      values.title.trim() !== competition.title ||
      values.summary.trim() !== competition.summary ||
      values.rules.trim() !== competition.rules ||
      values.registrationDeadline !== initialDeadlineLocal
    )
  }, [competition, getValues, initialDeadlineLocal, isEdit])

  // 同组件内 :id 变化不重挂载（如 /new → /comp-001/edit），数据到位后显式重置表单（D3）
  useEffect(() => {
    reset(defaultValues)
  }, [defaultValues, reset])

  const changeStatus = useCallback(
    async (status: CompetitionStatus) => {
      if (!competition) return
      // PR #18 复查意见：存在未保存修改时阻止发布/下架，避免输入被静默覆盖
      if (hasUnsavedChanges()) {
        setNotice({
          tone: 'warning',
          text: '有未保存的修改：请先点「保存修改」，再发布或下架。',
        })
        return
      }
      setActionPending(true)
      setNotice(null)
      try {
        const response = await apiRequest<{ item: Competition }>(
          `/admin/competitions/${encodeURIComponent(competition.id)}`,
          { method: 'PATCH', body: { status } },
        )
        setLoadState({ phase: 'done', competition: response.item })
        setNotice({
          tone: 'success',
          text:
            status === 'published'
              ? '发布成功：比赛已通过公开接口对前台可见。'
              : '下架成功：比赛已从公开接口隐藏，报名同时关闭。',
        })
      } catch (error) {
        setNotice({
          tone: 'warning',
          text: error instanceof ApiError ? error.message : '请求未完成，请稍后重试。',
        })
      } finally {
        setActionPending(false)
      }
    },
    [competition, hasUnsavedChanges],
  )

  const onSubmit = async (values: EditValues) => {
    // 截止时间（PR #14 复查意见）：
    // 1) 编辑时时间未修改 → 沿用后台原值原字符串；
    // 2) 修改过 → datetime-local 值按北京时间 +08:00 转 UTC ISO 8601（含秒含时区，满足 C 校验）。
    let deadlineIso: string
    if (isEdit && competition && values.registrationDeadline === initialDeadlineLocal) {
      deadlineIso = competition.registrationDeadline
    } else {
      deadlineIso = isoFromLocalInput(values.registrationDeadline)
      if (!deadlineIso) {
        setNotice({ tone: 'warning', text: '报名截止时间无效：请重新选择。' })
        return
      }
    }

    const body = {
      title: values.title.trim(),
      summary: values.summary.trim(),
      rules: values.rules.trim(),
      registrationDeadline: deadlineIso,
    }

    setNotice(null)
    try {
      if (isEdit && competition) {
        const response = await apiRequest<{ item: Competition }>(
          `/admin/competitions/${encodeURIComponent(competition.id)}`,
          { method: 'PATCH', body },
        )
        setLoadState({ phase: 'done', competition: response.item })
        setNotice({ tone: 'success', text: '保存成功：修改已由后台保存。' })
      } else {
        await apiRequest<{ item: Competition }>('/admin/competitions', { method: 'POST', body })
        navigate('/admin/competitions', { replace: true })
      }
    } catch (error) {
      setNotice({
        tone: 'warning',
        text: error instanceof ApiError ? error.message : '请求未完成，请稍后重试。',
      })
    }
  }

  if (isEdit && loading) {
    return (
      <section className="container-x py-16 md:py-24">
        <Link to="/admin/competitions" className="link-slide font-mono text-[13px] text-muted-foreground">
          ← 返回比赛管理
        </Link>
        <p className="mt-10 font-mono text-sm text-muted-foreground">正在加载比赛数据…</p>
      </section>
    )
  }

  if (isEdit && loadState.phase === 'error') {
    return (
      <section className="container-x py-16 md:py-24">
        <Link to="/admin/competitions" className="link-slide font-mono text-[13px] text-muted-foreground">
          ← 返回比赛管理
        </Link>
        <p className="mt-10 text-sm text-accent">{loadState.message}</p>
        <button
          type="button"
          onClick={retryLoad}
          className="link-slide mt-4 font-mono text-[13px] text-muted-foreground transition-colors duration-200 hover:text-primary"
        >
          重试 →
        </button>
      </section>
    )
  }

  if (isEdit && !competition) {
    return (
      <section className="container-x py-16 md:py-24">
        <Link to="/admin/competitions" className="link-slide font-mono text-[13px] text-muted-foreground">
          ← 返回比赛管理
        </Link>
        <p className="mt-10 font-mono text-sm text-muted-foreground">比赛不存在或已不可见。</p>
      </section>
    )
  }

  return (
    <section className="container-x py-16 md:py-24">
      <Link to="/admin/competitions" className="link-slide font-mono text-[13px] text-muted-foreground">
        ← 返回比赛管理
      </Link>

      <AdminPageHeader
        title={isEdit ? '编辑比赛' : '新建比赛'}
        desc={
          isEdit
            ? `最近更新：${formatBeijingTime(competition!.updatedAt)}`
            : '保存后生成草稿，草稿不在前台任何公开位置出现。'
        }
        actions={
          isEdit ? (
            <>
              <CompetitionStatusBadge status={competition!.status} />
              {competition!.status === 'published' ? (
                <button
                  type="button"
                  className="btn-outline disabled:pointer-events-none disabled:opacity-50"
                  disabled={actionPending}
                  onClick={() => changeStatus('offline')}
                >
                  下架
                </button>
              ) : (
                <button
                  type="button"
                  className="btn-primary disabled:pointer-events-none disabled:opacity-50"
                  disabled={actionPending}
                  onClick={() => changeStatus('published')}
                >
                  发布 <span className="btn-arrow font-mono" aria-hidden>→</span>
                </button>
              )}
            </>
          ) : undefined
        }
      />

      <form className="mt-12 max-w-[720px] space-y-6" onSubmit={handleSubmit(onSubmit)} noValidate>
        <div>
          <label htmlFor="competition-title" className={labelClass}>
            比赛名称
          </label>
          <input
            id="competition-title"
            type="text"
            maxLength={120}
            className={inputClass}
            {...register('title')}
          />
          {errors.title && <p className="mt-1.5 text-[13px] text-accent">{errors.title.message}</p>}
        </div>

        <div>
          <label htmlFor="competition-summary" className={labelClass}>
            比赛简介
          </label>
          <textarea
            id="competition-summary"
            maxLength={1000}
            className={textareaClass}
            {...register('summary')}
          />
          {errors.summary && (
            <p className="mt-1.5 text-[13px] text-accent">{errors.summary.message}</p>
          )}
        </div>

        <div>
          <label htmlFor="competition-rules" className={labelClass}>
            比赛规则
          </label>
          <textarea
            id="competition-rules"
            maxLength={10000}
            className={textareaClass}
            {...register('rules')}
          />
          {errors.rules && <p className="mt-1.5 text-[13px] text-accent">{errors.rules.message}</p>}
        </div>

        <div>
          <label htmlFor="competition-deadline" className={labelClass}>
            报名截止时间（北京时间）
          </label>
          <input
            id="competition-deadline"
            type="datetime-local"
            step={1}
            className={inputClass}
            {...register('registrationDeadline')}
          />
          {errors.registrationDeadline && (
            <p className="mt-1.5 text-[13px] text-accent">{errors.registrationDeadline.message}</p>
          )}
        </div>

        {notice && <p className={noticeClass(notice.tone)}>{notice.text}</p>}

        <div className="flex items-center gap-3 pt-2">
          <button
            type="submit"
            disabled={isSubmitting}
            className="btn-primary disabled:pointer-events-none disabled:opacity-50"
          >
            {isEdit ? (isSubmitting ? '保存中…' : '保存修改') : isSubmitting ? '创建中…' : '保存为草稿'}
          </button>
          <Link to="/admin/competitions" className="btn-outline">
            取消
          </Link>
        </div>
      </form>

      {isEdit && id && <GuideConfigSection competitionId={id} />}
    </section>
  )
}
