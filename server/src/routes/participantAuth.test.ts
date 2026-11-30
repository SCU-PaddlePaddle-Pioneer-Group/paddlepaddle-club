import assert from 'node:assert/strict'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import test from 'node:test'
import { hashPassword } from '../auth/password.js'
import { createApp } from '../app.js'
import { openDatabase } from '../db/database.js'
import { applyMigrations } from '../db/migrate.js'

const sessionSecret = 'test-only-session-secret-that-is-long-enough'
const allowedOrigin = 'http://localhost:3000'

async function createTestApi() {
  const database = openDatabase(':memory:')
  applyMigrations(database)
  database
    .prepare(
      'INSERT INTO admins (id, username, password_hash, created_at) VALUES (?, ?, ?, ?)',
    )
    .run(
      'admin-1',
      'test-admin',
      hashPassword('test-admin-password'),
      new Date().toISOString(),
    )

  const server = createApp(database, { sessionSecret }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address() as AddressInfo

  return {
    database,
    baseUrl: `http://127.0.0.1:${address.port}`,
    close: async () => {
      await new Promise<void>((resolve, reject) => {
        server.close((error) => {
          if (error) {
            reject(error)
          } else {
            resolve()
          }
        })
      })
      database.close()
    },
  }
}

function getCookie(response: Response, prefix: string): string {
  const header = response.headers.get('set-cookie')
  assert.ok(header)
  const cookie = header.split(';', 1)[0]
  assert.ok(cookie.startsWith(prefix))
  return cookie
}

test('participant registration and sessions are isolated from admin sessions', async () => {
  const api = await createTestApi()
  try {
    const adminLogin = await fetch(`${api.baseUrl}/api/admin/login`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: allowedOrigin,
      },
      body: JSON.stringify({
        username: 'test-admin',
        password: 'test-admin-password',
      }),
    })
    assert.equal(adminLogin.status, 200)
    const adminCookie = getCookie(adminLogin, 'club.sid=')

    const registration = await fetch(`${api.baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: allowedOrigin,
      },
      body: JSON.stringify({
        username: '  Test.User  ',
        password: 'test-participant-password',
      }),
    })
    assert.equal(registration.status, 201)
    assert.equal(
      registration.headers.get('set-cookie')?.startsWith('participant.sid='),
      true,
    )
    const participantCookie = getCookie(registration, 'participant.sid=')
    const registrationBody = (await registration.json()) as {
      user: { id: string; username: string }
    }
    assert.equal(registrationBody.user.username, 'test.user')

    const participantMe = await fetch(`${api.baseUrl}/api/auth/me`, {
      headers: { cookie: participantCookie },
    })
    assert.equal(participantMe.status, 200)

    const adminMeWithAdminCookie = await fetch(
      `${api.baseUrl}/api/admin/me`,
      { headers: { cookie: adminCookie } },
    )
    assert.equal(adminMeWithAdminCookie.status, 200)

    const adminMeWithParticipantCookie = await fetch(
      `${api.baseUrl}/api/admin/me`,
      { headers: { cookie: participantCookie } },
    )
    assert.equal(adminMeWithParticipantCookie.status, 401)

    const participantMeWithAdminCookie = await fetch(
      `${api.baseUrl}/api/auth/me`,
      { headers: { cookie: adminCookie } },
    )
    assert.equal(participantMeWithAdminCookie.status, 401)

    const logout = await fetch(`${api.baseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: {
        origin: allowedOrigin,
        cookie: participantCookie,
      },
    })
    assert.equal(logout.status, 200)
    const reusedCookie = await fetch(`${api.baseUrl}/api/auth/me`, {
      headers: { cookie: participantCookie },
    })
    assert.equal(reusedCookie.status, 401)

    assert.equal(
      api.database.prepare('SELECT COUNT(*) AS count FROM sessions').get()
        ?.count,
      1,
    )
    assert.equal(
      api.database
        .prepare('SELECT COUNT(*) AS count FROM participant_sessions')
        .get()?.count,
      0,
    )
  } finally {
    await api.close()
  }
})

test('participant registration rejects invalid and duplicate usernames', async () => {
  const api = await createTestApi()
  try {
    const request = (username: string, password = 'test-participant-password') =>
      fetch(`${api.baseUrl}/api/auth/register`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: allowedOrigin,
        },
        body: JSON.stringify({ username, password }),
      })

    assert.equal((await request('ab')).status, 400)
    assert.equal((await request('valid.user')).status, 201)
    const duplicate = await request(' VALID.USER ')
    assert.equal(duplicate.status, 409)
    const duplicateBody = (await duplicate.json()) as {
      error: { code: string }
    }
    assert.equal(duplicateBody.error.code, 'USERNAME_TAKEN')
    assert.equal(
      api.database.prepare('SELECT COUNT(*) AS count FROM users').get()?.count,
      1,
    )
    const passwordHash = api.database
      .prepare('SELECT password_hash FROM users')
      .get()?.password_hash
    assert.ok(typeof passwordHash === 'string')
    assert.equal(passwordHash.startsWith('scrypt$'), true)
  } finally {
    await api.close()
  }
})

test('participant login uses generic failures and has a bounded rate limit', async () => {
  const api = await createTestApi()
  try {
    const login = () =>
      fetch(`${api.baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: allowedOrigin,
        },
        body: JSON.stringify({
          username: 'missing-user',
          password: 'test-participant-password',
        }),
      })

    for (let attempt = 0; attempt < 10; attempt += 1) {
      const response = await login()
      assert.equal(response.status, 401)
      const body = (await response.json()) as { error: { code: string } }
      assert.equal(body.error.code, 'INVALID_CREDENTIALS')
    }
    const rateLimited = await login()
    assert.equal(rateLimited.status, 429)
    assert.ok(Number(rateLimited.headers.get('retry-after')) > 0)
  } finally {
    await api.close()
  }
})
