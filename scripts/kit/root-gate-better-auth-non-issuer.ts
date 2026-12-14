import assert from 'node:assert/strict'
import { request as httpRequest } from 'node:http'

// ADR-0027 D6: type only the local D1 binding seam used by this probe.
type ProbeD1Statement = {
  bind(...values: (string | number)[]): ProbeD1Statement
  all<Row>(): Promise<{ results: Row[] }>
}
export type ProbeD1Database = {
  prepare(sql: string): ProbeD1Statement
  batch(statements: ProbeD1Statement[]): Promise<unknown>
}
/** The local runtime seam a non-issuer proof addresses: its loopback listener and named Worker. */
export type NonIssuerRuntime = {
  ready: Promise<URL>
  getWorker(name: string): Promise<unknown>
}

export const fixtureClientOrigin = 'https://root-client.example.invalid'
export const fixtureOrigin = 'https://root-fixture.example.invalid'

function nonIssuerOrigins(vars: Record<string, unknown> | undefined) {
  const origins = new Set([fixtureOrigin])
  for (const key of ['MCP_PUBLIC_URL', 'BETTER_AUTH_URL']) {
    const value = vars?.[key]
    if (value === undefined || value === '') continue
    const url = typeof value === 'string' && URL.canParse(value) ? new URL(value) : undefined
    assert.ok(
      url?.protocol === 'https:' || url?.protocol === 'http:',
      `${key} must be an HTTP(S) URL to check this non-issuer`,
    )
    origins.add(url.origin)
  }
  return origins
}

function requestLocalWorker(
  listener: URL,
  workerName: string,
  url: URL,
  method: string,
  body: string | undefined,
) {
  // The host and scheme in the Worker request need not match its loopback
  // connection. Use native HTTP so fetch cannot substitute the loopback Host.
  const { promise, resolve, reject } = Promise.withResolvers<{
    status: number | undefined
    hasCookie: boolean
  }>()
  const request = httpRequest(
    listener,
    {
      method,
      path: url.pathname,
      headers: {
        'MF-Original-URL': url.href,
        'MF-Route-Override': workerName,
        Host: url.host,
        origin: fixtureClientOrigin,
        'content-type': 'application/json',
      },
    },
    (response) => {
      response.once('error', reject)
      response.once('end', () => {
        resolve({
          status: response.statusCode,
          hasCookie: 'set-cookie' in response.headers,
        })
      })
      response.resume()
    },
  )
  request.once('error', reject)
  request.end(body)
  return promise
}

export async function proveNonIssuer(
  runtime: NonIssuerRuntime,
  workerName: string,
  config: { vars?: Record<string, unknown> },
  probe: { email: string; password: string },
  db: ProbeD1Database | undefined,
) {
  const listener = await runtime.ready
  assert.ok(
    listener.protocol === 'http:' && listener.hostname === '127.0.0.1',
    'Root requires an HTTP loopback Worker listener',
  )
  // Do not mistake the router's 404 for the named Worker returning 404.
  await runtime.getWorker(workerName)
  const sessions = db?.prepare('SELECT id FROM session LIMIT 1')
  assert.ok(
    !(await sessions?.all())?.results.length,
    'non-issuer fixture must start without a Better Auth session',
  )
  const credentials = JSON.stringify({
    email: probe.email,
    password: probe.password,
    rememberMe: true,
  })
  for (const origin of nonIssuerOrigins(config.vars)) {
    for (const [method, path] of [
      ['POST', '/api/auth/sign-in/email'],
      ['GET', '/api/auth/get-session'],
      ['GET', '/api/auth/ok'],
    ]) {
      const response = await requestLocalWorker(
        listener,
        workerName,
        new URL(path, origin),
        method,
        method === 'POST' ? credentials : undefined,
      )
      assert.equal(response.status, 404, `${method} ${path}: expected HTTP 404`)
      assert.ok(!response.hasCookie, `${method} ${path}: issued Set-Cookie`)
      assert.ok(
        !(await sessions?.all())?.results.length,
        `${method} ${path}: created a Better Auth session`,
      )
    }
  }
}
