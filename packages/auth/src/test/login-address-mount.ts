/** The real Kit mount with the internal login address composition, on a synthetic store. */
import { AppError } from '@kit/core'
import { createSqliteD1 } from '@kit/db/testing'
import type Database from 'better-sqlite3'
import { drizzle } from 'drizzle-orm/d1'
import { Hono } from 'hono'
import * as z from 'zod'
import type { AuthEmailPort } from '../auth-email'
import { composeBetterAuth } from '../better-auth-factory'
import type { KitComposition } from '../construction/kit-composition'
import { type BetterAuthHandlerEnv, createBetterAuthHandler } from '../policy/better-auth-handler'
import type { KitRepoDb } from '../repos/db-type'

export const origin = 'https://auth.example.test'
const password = 'p'.repeat(16)
export const confirmPage = '/settings/addresses/confirm'

export type SentMail = Parameters<AuthEmailPort['send']>[0]
type Reply = { status: number; body: unknown; cookies: string[]; headers: Headers }
const signedUp = z.object({ user: z.object({ id: z.string() }) })
type Call = { cookie?: string; body?: object; headers?: Record<string, string>; ip?: string }

export function loginAddressMount(
  sqlite: Database.Database,
  {
    port,
    composition = { loginAddressProofs: {} },
  }: { port?: AuthEmailPort; composition?: KitComposition } = {},
) {
  const d1 = createSqliteD1(sqlite)
  const db: KitRepoDb = drizzle(d1 as Parameters<typeof drizzle>[0])
  const sent: SentMail[] = []
  const recording: AuthEmailPort = {
    async send(input) {
      sent.push(input)
      return { ok: true, transport: 'test' }
    },
  }
  const auth = composeBetterAuth(
    {
      database: d1,
      secret: 'x'.repeat(40),
      baseURL: origin,
      trustedOrigins: [origin],
      useSecureCookies: false,
      allowPublicSignup: true,
      emailPort: port ?? recording,
      emailConfig: {
        productName: 'Example',
        fallbackLocale: 'en',
        resolveRecipientLocale: () => undefined,
      },
    },
    composition,
  )
  const app = new Hono<BetterAuthHandlerEnv>()
  app.use('*', async (c, next) => {
    c.set('db', db)
    c.set('betterAuth', auth)
    c.set('requestId', 'req_test')
    await next()
  })
  app.all('/api/auth/*', createBetterAuthHandler())
  app.onError((error) =>
    error instanceof AppError
      ? Response.json({ code: error.code }, { status: error.status })
      : Response.json({ code: 'UNEXPECTED' }, { status: 500 }),
  )
  // Each request gets its own platform address unless a test sets one: the address bucket is
  // exercised elsewhere and would otherwise end a long journey.
  let nextIp = 0
  const call = async (method: string, path: string, options: Call = {}): Promise<Reply> => {
    nextIp++
    const headers: Record<string, string> = {
      origin,
      'cf-connecting-ip': options.ip ?? `10.0.${nextIp >> 8}.${nextIp & 255}`,
      ...(options.body ? { 'content-type': 'application/json' } : {}),
      ...(options.cookie ? { cookie: options.cookie } : {}),
      ...options.headers,
    }
    const response = await app.request(`${origin}/api/auth${path}`, {
      method,
      headers,
      ...(options.body ? { body: JSON.stringify(options.body) } : {}),
    })
    const text = await response.text()
    return {
      status: response.status,
      body: text ? JSON.parse(text) : null,
      cookies: response.headers.getSetCookie(),
      headers: response.headers,
    }
  }

  /** Signs up through the mount; `verified` then marks the primary as an App would after proof. */
  const holder = async (email: string, verified = true) => {
    const signUp = await call('POST', '/sign-up/email', {
      body: { email, password, name: 'Synthetic' },
    })
    if (signUp.status !== 200) throw new Error(`sign-up failed: ${signUp.status}`)
    const { id } = signedUp.parse(signUp.body).user
    if (verified) sqlite.prepare('UPDATE "user" SET email_verified = 1 WHERE id = ?').run(id)
    return { id, cookie: cookieHeader(signUp.cookies) }
  }

  const signIn = async (email: string) => {
    const reply = await call('POST', '/sign-in/email', { body: { email, password } })
    if (reply.status !== 200) throw new Error(`sign-in failed: ${reply.status}`)
    return cookieHeader(reply.cookies)
  }

  const requestAddress = (cookie: string, email: string, callbackURL = confirmPage) =>
    call('POST', '/login-addresses/request', { cookie, body: { email, callbackURL } })
  const prove = (cookie: string, token: string) =>
    call('POST', '/login-addresses/prove', { cookie, body: { token } })
  const list = (cookie: string) => call('GET', '/login-addresses', { cookie })

  return { db, auth, sent, call, holder, signIn, requestAddress, prove, list }
}

function cookieHeader(setCookies: string[]): string {
  return setCookies
    .map((cookie) => cookie.split(';', 1)[0]!)
    .filter((pair) => !pair.endsWith('='))
    .join('; ')
}

/** The token of a proof link, read from the mail as its recipient would. */
export function proofToken(mail: SentMail | undefined): string {
  const match = mail?.text.match(/[?&]token=([A-Za-z0-9]+)/)
  if (!match) throw new Error('no proof link in mail')
  return match[1]!
}

/** Every row an address operation must leave alone, for before/after comparison. */
export function identitySnapshot(sqlite: Database.Database) {
  return {
    users: sqlite
      .prepare('SELECT id, email, name, disabled, credential_generation FROM "user" ORDER BY id')
      .all(),
    accounts: sqlite
      .prepare('SELECT id, user_id, provider_id, account_id, password FROM account ORDER BY id')
      .all(),
    sessions: sqlite
      .prepare('SELECT id, user_id, token, credential_generation FROM session ORDER BY id')
      .all(),
    members: sqlite.prepare('SELECT id, user_id, organization_id, role FROM member').all(),
  }
}
