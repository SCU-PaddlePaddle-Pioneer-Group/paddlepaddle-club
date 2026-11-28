import { useEffect, useState } from 'react'
import { Link, Navigate, Outlet, useLocation, useNavigate } from 'react-router'
import { ApiError } from '@/lib/api'
import { participantLoginPath } from '@/lib/participant-navigation'

export interface ParticipantIdentity {
  id: string
  username: string
}

interface ParticipantAccessProps {
  /** 接入时由 B/C 适配真实参赛者接口；不可传入管理员身份或本地缓存身份。 */
  loadSession: (signal: AbortSignal) => Promise<ParticipantIdentity>
  logout: () => Promise<void>
}

type SessionState =
  | { key: string; status: 'ready'; user: ParticipantIdentity }
  | { key: string; status: 'unauthorized' }
  | { key: string; status: 'error' }

/** A 的参赛路由守卫。暂不挂入 App，待真实登录页及接口就绪后接入。 */
export default function ParticipantAccess({ loadSession, logout }: ParticipantAccessProps) {
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const [attempt, setAttempt] = useState(0)
  const [session, setSession] = useState<SessionState | null>(null)
  const [loggingOut, setLoggingOut] = useState(false)
  const [logoutError, setLogoutError] = useState('')
  const key = `${pathname}:${attempt}`

  useEffect(() => {
    const controller = new AbortController()
    let active = true
    loadSession(controller.signal)
      .then(user => {
        if (!user || typeof user.id !== 'string' || !user.id.trim()
          || typeof user.username !== 'string' || !user.username.trim()) {
          throw new Error('Invalid participant identity')
        }
        if (active) setSession({ key, status: 'ready', user })
      })
      .catch((error: unknown) => {
        if (active) setSession({ key, status: error instanceof ApiError && error.status === 401 ? 'unauthorized' : 'error' })
      })
    return () => { active = false; controller.abort() }
  }, [key, loadSession])

  async function handleLogout() {
    setLoggingOut(true)
    setLogoutError('')
    try {
      await logout()
      navigate(participantLoginPath(pathname), { replace: true })
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) navigate(participantLoginPath(pathname), { replace: true })
      else setLogoutError('退出未完成，请重试。')
    } finally { setLoggingOut(false) }
  }

  if (session?.key !== key) return <p className="container-x py-16" role="status">正在确认参赛者身份…</p>
  if (session.status === 'unauthorized') return <Navigate to={participantLoginPath(pathname)} replace />
  if (session.status === 'error') return (
    <section className="container-x py-16" aria-labelledby="participant-access-title">
      <h1 id="participant-access-title" className="section-title">暂时无法确认登录状态</h1>
      <p className="mt-4 text-muted-foreground" role="alert">请检查网络或稍后重试。</p>
      <div className="mt-6 flex flex-wrap items-center gap-6">
        <button type="button" className="btn-outline" onClick={() => setAttempt(value => value + 1)}>重新加载</button>
        <Link to="/competitions" className="link-slide">返回赛事中心</Link>
      </div>
    </section>
  )

  return <>
    <div className="border-b border-border bg-secondary/50">
      <nav className="container-x flex flex-wrap items-center gap-5 py-4 text-sm" aria-label="参赛者导航">
        <span className="max-w-full break-all text-muted-foreground">参赛者：{session.user.username}</span>
        <Link to="/competitions" className="link-slide text-primary">赛事中心</Link>
        <Link to="/my/applications" className="link-slide text-primary">我的报名</Link>
        <button type="button" className="ml-auto font-semibold text-primary disabled:opacity-50" disabled={loggingOut} onClick={handleLogout}>
          {loggingOut ? '正在退出…' : '退出登录'}
        </button>
      </nav>
      {logoutError && <p className="container-x pb-4 text-sm text-accent" role="alert">{logoutError}</p>}
    </div>
    <Outlet context={session.user} />
  </>
}
