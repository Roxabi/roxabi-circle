import { RouterProvider } from '@tanstack/react-router'
import { fireEvent, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type * as ApiModule from '../lib/api'
import { ApiError, apiFetch } from '../lib/api'
import { en } from '../messages/en'
import { routeTree } from '../routeTree'
import { createApiDispatcher } from '../test/api-mock'
import { createTestQueryClient } from '../test/query-client'
import { createTestRouter, renderWithAppProviders } from '../test/render'

vi.mock('../lib/api', async () => {
  const actual = await vi.importActual<typeof ApiModule>('../lib/api')
  return { ...actual, apiFetch: vi.fn() }
})

beforeEach(() => {
  localStorage.setItem('kit.locale', 'en')
  vi.mocked(apiFetch).mockImplementation(
    createApiDispatcher()
      .on('GET', '/health', () => ({ ok: true, requestId: 'r' }))
      .on('GET', '/api/me', () => {
        throw new ApiError(401, {
          error: { code: 'UNAUTHORIZED', message: 'anonymous' },
          requestId: 'r',
        })
      })
      .on('POST', '/api/auth/request-password-reset', () => ({}))
      .on('POST', '/api/auth/sign-in/magic-link', () => ({})).fetch,
  )
})
afterEach(() => vi.unstubAllEnvs())

async function open(path: string) {
  const queryClient = createTestQueryClient()
  const router = createTestRouter(routeTree, path, queryClient)
  await router.load()
  renderWithAppProviders(<RouterProvider router={router} />, { queryClient })
}

describe.each([true, false])('email hint with DEV=%s', (dev) => {
  it('keeps the reset response generic and shows the hint only in development', async () => {
    vi.stubEnv('DEV', dev)
    await open('/forgot-password')
    const email = await screen.findByLabelText('Email')
    fireEvent.change(email, { target: { value: 'person@example.com' } })
    fireEvent.click(screen.getByRole('button', { name: 'Send reset link' }))
    expect(await screen.findByText(en.forgotSentDesc)).toBeTruthy()
    expect(Boolean(screen.queryByText(en.localEmailHint))).toBe(dev)
  })

  it('keeps the magic-link response generic and shows the hint only in development', async () => {
    vi.stubEnv('DEV', dev)
    await open('/login')
    fireEvent.click(await screen.findByRole('button', { name: 'Magic link' }))
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'person@example.com' } })
    fireEvent.click(screen.getByRole('button', { name: 'Send magic link' }))
    expect(await screen.findByText(en.magicSentDesc)).toBeTruthy()
    expect(Boolean(screen.queryByText(en.localEmailHint))).toBe(dev)
  })
})
