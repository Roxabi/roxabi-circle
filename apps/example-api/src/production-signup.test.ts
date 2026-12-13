import { execFileSync } from 'node:child_process'
import { fileURLToPath, URL } from 'node:url'
import { describe, expect, it } from 'vitest'
import { createApp } from './app'
import { createMemoryEnv } from './test/memory-env'

describe('Example API production configuration', () => {
  it('keeps public signup closed with deployer-provided values', async () => {
    const path = fileURLToPath(new URL('../wrangler.toml', import.meta.url))
    const config = JSON.parse(
      execFileSync(
        'bun',
        [
          '-e',
          'console.log(JSON.stringify(Bun.TOML.parse(await Bun.file(process.argv[1]).text())))',
          path,
        ],
        { encoding: 'utf8' },
      ),
    ) as { vars?: Record<string, string>; env: Record<string, { vars?: Record<string, string> }> }
    expect(config.env.production).toBeDefined()
    for (const vars of [config.vars, ...Object.values(config.env).map((env) => env.vars)]) {
      expect(vars?.ALLOW_PUBLIC_SIGNUP?.trim().toLowerCase()).not.toBe('true')
    }
    const env = createMemoryEnv({
      ...config.env.production.vars,
      CORS_ORIGINS: 'https://app.example.com',
      BETTER_AUTH_URL: 'https://api.example.com',
      ...{ EMAIL_FROM: 'noreply@example.com' },
    })
    const response = await createApp().request('/health', {}, env)
    expect(response.status).toBe(200)
    expect((await response.json()) as { allowPublicSignup: boolean }).toMatchObject({
      allowPublicSignup: false,
    })
  })
})
