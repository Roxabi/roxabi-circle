import { screen, waitFor } from '@testing-library/react'
import type { UserEvent } from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { identity } from './identity/identity'
import { organizationQueryKey } from './organization'
import { alpha, beta, json, members, mount, session, stubApi } from './test/fixtures'

async function switchTo(user: UserEvent, from: string, to: string) {
  await user.click(screen.getByRole('button', { name: new RegExp(from) }))
  await user.click(await screen.findByRole('menuitemradio', { name: to }))
}

describe('Organization switching', () => {
  it('drops the previous Organization data and refetches it before showing it again', async () => {
    const calls = { 'org-a': 0, 'org-b': 0 }
    stubApi((path) => {
      if (path === '/api/me') return json(session())
      if (path === '/api/orgs/org-a/members') return json(members(`alpha-${++calls['org-a']}`))
      if (path === '/api/orgs/org-b/members') return json(members(`beta-${++calls['org-b']}`))
      throw new Error(`Unexpected request: ${path}`)
    })
    const { user, queryClient } = mount('/members')
    expect(await screen.findByText('alpha-1')).toBeInTheDocument()

    await switchTo(user, 'Alpha', 'Beta')
    expect(queryClient.getQueryData(organizationQueryKey(alpha.id, 'members'))).toBeUndefined()
    expect(await screen.findByText('beta-1')).toBeInTheDocument()
    expect(screen.queryByText('alpha-1')).toBeNull()
    expect(localStorage.getItem(identity.storageKeys.organization)).toBe(beta.id)

    await switchTo(user, 'Beta', 'Alpha')
    expect(screen.queryByText('alpha-1')).toBeNull()
    expect(await screen.findByText('alpha-2')).toBeInTheDocument()
    expect(calls).toEqual({ 'org-a': 2, 'org-b': 1 })
  })

  it('discards a late response for the previous Organization', async () => {
    let releaseAlpha: ((response: Response) => void) | undefined
    let alphaSignal: AbortSignal | undefined
    stubApi((path, init) => {
      if (path === '/api/me') return json(session())
      if (path === '/api/orgs/org-a/members') {
        alphaSignal = init?.signal ?? undefined
        // The server answers even after the client gave up on the request.
        return new Promise<Response>((resolve) => {
          releaseAlpha = resolve
        })
      }
      if (path === '/api/orgs/org-b/members') return json(members('beta-user'))
      throw new Error(`Unexpected request: ${path}`)
    })
    const { user, queryClient } = mount('/members')
    expect(await screen.findByText('Loading members…')).toBeInTheDocument()
    await waitFor(() => expect(releaseAlpha).toBeDefined())

    await switchTo(user, 'Alpha', 'Beta')
    expect(await screen.findByText('beta-user')).toBeInTheDocument()
    expect(alphaSignal?.aborted).toBe(true)

    releaseAlpha?.(json(members('alpha-late')))
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(screen.queryByText('alpha-late')).toBeNull()
    expect(screen.getByText('beta-user')).toBeInTheDocument()
    expect(
      queryClient.getQueryCache().findAll({ queryKey: organizationQueryKey(alpha.id) }),
    ).toEqual([])
  })

  it('drops the data of an Organization whose membership disappears', async () => {
    let orgs = [alpha, beta]
    stubApi((path) => {
      if (path === '/api/me') return json(session(orgs))
      if (path === '/api/orgs/org-a/members') return json(members('alpha-user'))
      if (path === '/api/orgs/org-b/members') return json(members('beta-user'))
      throw new Error(`Unexpected request: ${path}`)
    })
    const { queryClient } = mount('/members')
    expect(await screen.findByText('alpha-user')).toBeInTheDocument()

    orgs = [beta]
    await queryClient.invalidateQueries({ queryKey: ['session'] })
    expect(await screen.findByText('beta-user')).toBeInTheDocument()
    expect(screen.queryByText('alpha-user')).toBeNull()
    expect(
      queryClient.getQueryCache().findAll({ queryKey: organizationQueryKey(alpha.id) }),
    ).toEqual([])
  })

  it('ignores a remembered Organization outside the current memberships', async () => {
    localStorage.setItem(identity.storageKeys.organization, 'org-removed')
    stubApi((path) => {
      if (path === '/api/me') return json(session([beta]))
      throw new Error(`Unexpected request: ${path}`)
    })
    mount('/')
    expect(
      await screen.findByText('You are working in Beta with the member role.'),
    ).toBeInTheDocument()
  })

  it('selects and offers only active Organizations', async () => {
    localStorage.setItem(identity.storageKeys.organization, alpha.id)
    stubApi((path) => {
      if (path === '/api/me') return json(session([{ ...alpha, status: 'suspended' }, beta]))
      throw new Error(`Unexpected request: ${path}`)
    })
    const { user } = mount('/')
    expect(
      await screen.findByText('You are working in Beta with the member role.'),
    ).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /Beta/ }))
    expect(await screen.findByRole('menuitemradio', { name: /Beta/ })).toBeInTheDocument()
    expect(screen.queryByRole('menuitemradio', { name: /Alpha/ })).toBeNull()
  })

  it('starts in the remembered Organization and forgets it on sign-out', async () => {
    localStorage.setItem(identity.storageKeys.organization, beta.id)
    stubApi((path) => {
      if (path === '/api/me') return json(session())
      if (path === '/api/auth/sign-out') return json({})
      throw new Error(`Unexpected request: ${path}`)
    })
    const { user, queryClient } = mount('/')
    expect(
      await screen.findByText('You are working in Beta with the member role.'),
    ).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /Person/ }))
    await user.click(await screen.findByRole('menuitem', { name: 'Sign out' }))
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument()
    expect(localStorage.getItem(identity.storageKeys.organization)).toBeNull()
    expect(queryClient.getQueryCache().getAll()).toEqual([])
  })
})
