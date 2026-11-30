import { randomUUID } from 'node:crypto'
import { Router } from 'express'
import type { Request, Response } from 'express'
import type { DatabaseSync } from 'node:sqlite'
import { hashPassword, verifyPassword } from '../auth/password.js'
import { ApiError } from '../errors.js'

const maxAuthRequests = 10
const authWindowMs = 15 * 60 * 1000
const maxTrackedSources = 5000
const maxPasswordLength = 1024

interface ParticipantRecord {
  id: string
  username: string
  password_hash: string
}

interface RateBucket {
  count: number
  resetAt: number
}

function getCredentials(
  body: unknown,
): { username: string; password: string } {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new ApiError(400, 'VALIDATION_ERROR', '请填写用户名和密码')
  }

  const fields = body as Record<string, unknown>
  if (
    Object.keys(fields).some(
      (field) => field !== 'username' && field !== 'password',
    ) ||
    typeof fields.username !== 'string' ||
    typeof fields.password !== 'string'
  ) {
    throw new ApiError(400, 'VALIDATION_ERROR', '请填写有效的用户名和密码')
  }

  const username = fields.username.trim().toLowerCase()
  if (
    !/^[a-z0-9._-]{3,64}$/.test(username) ||
    fields.password.length < 12 ||
    fields.password.length > maxPasswordLength
  ) {
    throw new ApiError(400, 'VALIDATION_ERROR', '用户名或密码格式无效')
  }

  return { username, password: fields.password }
}

function regenerateSession(request: Request): Promise<void> {
  return new Promise((resolve, reject) => {
    request.session.regenerate((error) => {
      if (error) {
        reject(error)
      } else {
        resolve()
      }
    })
  })
}

function saveSession(request: Request): Promise<void> {
  return new Promise((resolve, reject) => {
    request.session.save((error) => {
      if (error) {
        reject(error)
      } else {
        resolve()
      }
    })
  })
}

function destroySession(request: Request): Promise<void> {
  return new Promise((resolve, reject) => {
    request.session.destroy((error) => {
      if (error) {
        reject(error)
      } else {
        resolve()
      }
    })
  })
}

function clearParticipantCookie(
  response: Response,
  cookieSecure: boolean,
): void {
  response.clearCookie('participant.sid', {
    httpOnly: true,
    sameSite: 'lax',
    secure: cookieSecure,
    path: '/',
  })
}

export function createParticipantAuthRouter(
  database: DatabaseSync,
  cookieSecure: boolean,
): Router {
  const router = Router()
  const authRequests = new Map<string, RateBucket>()
  const dummyPasswordHash = hashPassword(randomUUID())

  const enforceRateLimit = (request: Request, response: Response): void => {
    const now = Date.now()
    for (const [source, bucket] of authRequests) {
      if (bucket.resetAt <= now) {
        authRequests.delete(source)
      }
    }

    const source = request.ip ?? request.socket.remoteAddress ?? 'unknown'
    const key = `${source}:${request.path}`
    const bucket = authRequests.get(key)
    if (bucket && bucket.count >= maxAuthRequests) {
      response.setHeader(
        'Retry-After',
        String(Math.max(1, Math.ceil((bucket.resetAt - now) / 1000))),
      )
      throw new ApiError(429, 'RATE_LIMITED', '请求过于频繁，请稍后重试')
    }

    if (!bucket && authRequests.size >= maxTrackedSources) {
      const oldestSource = authRequests.keys().next().value
      if (oldestSource !== undefined) {
        authRequests.delete(oldestSource)
      }
    }
    authRequests.set(
      key,
      bucket && bucket.resetAt > now
        ? { ...bucket, count: bucket.count + 1 }
        : { count: 1, resetAt: now + authWindowMs },
    )
  }

  router.post('/register', async (request, response) => {
    enforceRateLimit(request, response)
    const { username, password } = getCredentials(request.body)
    const id = randomUUID()
    const result = database
      .prepare(
        `INSERT INTO users (id, username, password_hash, created_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(username) DO NOTHING`,
      )
      .run(id, username, hashPassword(password), new Date().toISOString())

    if (Number(result.changes) === 0) {
      throw new ApiError(409, 'USERNAME_TAKEN', '用户名已被使用')
    }

    await regenerateSession(request)
    request.session.participantId = id
    await saveSession(request)
    authRequests.delete(`${request.ip ?? request.socket.remoteAddress ?? 'unknown'}:${request.path}`)
    response.status(201).json({ user: { id, username } })
  })

  router.post('/login', async (request, response) => {
    enforceRateLimit(request, response)
    const { username, password } = getCredentials(request.body)
    const user = database
      .prepare(
        'SELECT id, username, password_hash FROM users WHERE username = ? AND status = ?',
      )
      .get(username, 'active') as ParticipantRecord | undefined

    const passwordIsValid = verifyPassword(
      password,
      user?.password_hash ?? dummyPasswordHash,
    )
    if (!user || !passwordIsValid) {
      throw new ApiError(401, 'INVALID_CREDENTIALS', '用户名或密码不正确')
    }

    await regenerateSession(request)
    request.session.participantId = user.id
    await saveSession(request)
    authRequests.delete(`${request.ip ?? request.socket.remoteAddress ?? 'unknown'}:${request.path}`)
    response.status(200).json({
      user: {
        id: user.id,
        username: user.username,
      },
    })
  })

  router.get('/me', async (request, response) => {
    const participantId = request.session.participantId
    if (!participantId) {
      throw new ApiError(401, 'UNAUTHENTICATED', '请先登录')
    }

    const user = database
      .prepare('SELECT id, username, status FROM users WHERE id = ?')
      .get(participantId) as
      | { id: string; username: string; status: string }
      | undefined
    if (!user || user.status !== 'active') {
      await destroySession(request)
      clearParticipantCookie(response, cookieSecure)
      throw new ApiError(401, 'UNAUTHENTICATED', '请先登录')
    }

    response.status(200).json({ user: { id: user.id, username: user.username } })
  })

  router.post('/logout', async (request, response) => {
    if (request.session.participantId) {
      await destroySession(request)
    }
    clearParticipantCookie(response, cookieSecure)
    response.status(200).json({ ok: true })
  })

  return router
}
