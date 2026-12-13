import { createRootRoute, createRoute, createRouter } from '@tanstack/react-router'
import { screen, waitFor } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { identity } from './identity/identity'
import type { createAppRouter } from './router'
import { ErrorPage } from './shell/state-pages'
import { alpha, json, members, mount, session, stubApi } from './test/fixtures'

const fragile = { broken: false }

function Fragile() {
  if (fragile.broken) throw new Error('render failure')
  return <p>Recovered</p>
}

describe('shell session', () => {
  it('redirects an anonymous visitor, signs in, navigates and signs out', async () => {
    let signedIn = false
    const routes: Record<string, (init?: RequestInit) => Response> = {
      '/api/me': () => (signedIn ? json(session()) : json({}, 401)),
      '/api/auth/sign-in/email': (init) => {
        expect(JSON.parse(String(init?.body))).toEqual({
          email: 'person@example.test',
          password: 'pw',
        })
        signedIn = true
        return json({})
      },
      '/api/auth/sign-out': () => {
        signedIn = false
        return json({})
      },
      '/api/orgs/org-a/members': () => json(members('user-1', 'user-2')),
    }
    const api = stubApi((path, init) => {
      const route = routes[path]
      if (!route) throw new Error(`Unexpected request: ${path}`)
      return route(init)
    })
    const { user } = mount('/members')
    await user.type(await screen.findByLabelText('Email'), 'person@example.test')
    await user.type(screen.getByLabelText('Password'), 'pw')
    await user.click(screen.getByRole('button', { name: 'Sign in' }))

    expect(await screen.findByRole('heading', { name: 'Overview' })).toBeInTheDocument()
    expect(screen.getByText('You are working in Alpha with the owner role.')).toBeInTheDocument()
    expect(document.title).toBe(`Overview · ${identity.name}`)

    await user.click(screen.getByRole('link', { name: 'Members' }))
    expect(await screen.findByText('user-2')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Members' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Members' })).toHaveAttribute('data-active')

    await user.click(screen.getByRole('button', { name: /Person/ }))
    await user.click(await screen.findByRole('menuitem', { name: 'Sign out' }))
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument()
    expect(api.mock.calls.some(([path]) => path === '/api/auth/sign-out')).toBe(true)
  })

  it('keeps the form and reports a rejected sign-in', async () => {
    stubApi(() => json({}, 401))
    const { user } = mount('/login')
    await user.type(await screen.findByLabelText('Email'), 'person@example.test')
    await user.type(screen.getByLabelText('Password'), 'wrong')
    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Sign-in failed. Please try again.')
  })

  it('shows session errors without treating them as sign-out, then retries', async () => {
    let available = false
    stubApi((path) => {
      if (path === '/api/me') return available ? json(session()) : json({}, 503)
      throw new Error(`Unexpected request: ${path}`)
    })
    const { user } = mount('/')
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load your session.')
    available = true
    await user.click(screen.getByRole('button', { name: 'Retry' }))
    expect(await screen.findByRole('heading', { name: 'Overview' })).toBeInTheDocument()
  })

  it('returns to sign-in when an App query finds the session expired', async () => {
    let expired = false
    stubApi((path) => {
      if (path === '/api/me') return expired ? json({}, 401) : json(session())
      if (path === '/api/orgs/org-a/members') {
        expired = true
        return json({}, 401)
      }
      throw new Error(`Unexpected request: ${path}`)
    })
    mount('/members')
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument()
  })

  it('tells a user without an Organization what to do', async () => {
    stubApi(() => json(session([])))
    mount('/')
    expect(await screen.findByText('No active Organization')).toBeInTheDocument()
  })
})

describe('shell state pages', () => {
  it('shows the not-found page for an unknown address', async () => {
    stubApi(() => json(session()))
    const { user } = mount('/no-such-page')
    expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeInTheDocument()
    await user.click(screen.getByRole('link', { name: 'Go to home page' }))
    expect(await screen.findByRole('heading', { name: 'Overview' })).toBeInTheDocument()
  })

  it('shows the error page for a failing page and recovers on retry', async () => {
    fragile.broken = true
    const root = createRootRoute()
    const routeTree = root.addChildren([
      createRoute({ getParentRoute: () => root, path: '/', component: Fragile }),
    ])
    const router = createRouter({ routeTree, defaultErrorComponent: ErrorPage })
    const original = console.error
    console.error = () => {}
    try {
      const { user } = mount('/', router as unknown as ReturnType<typeof createAppRouter>)
      const alert = await screen.findByRole('alert')
      expect(alert).toHaveTextContent('Something went wrong')
      expect(alert).not.toHaveTextContent('render failure')
      fragile.broken = false
      await user.click(screen.getByRole('button', { name: 'Retry' }))
      expect(await screen.findByText('Recovered')).toBeInTheDocument()
    } finally {
      console.error = original
    }
  })

  it('switches theme and language from the user menu', async () => {
    stubApi(() => json(session([alpha])))
    const { user } = mount('/')
    await user.click(await screen.findByRole('button', { name: /Person/ }))
    await user.click(await screen.findByRole('menuitemradio', { name: 'Dark' }))
    await waitFor(() => expect(document.documentElement).toHaveClass('dark'))
    expect(localStorage.getItem(identity.storageKeys.theme)).toBe('dark')

    // Radio choices keep the menu open; the language items sit in the same menu.
    await user.click(screen.getByRole('menuitem', { name: 'Français' }))
    expect(await screen.findByRole('heading', { name: 'Vue d’ensemble' })).toBeInTheDocument()
    expect(document.documentElement.lang).toBe('fr')
  })
})
