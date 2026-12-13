import { apiFetch } from '@kit/api-client'
import { parseMe } from '@kit/api-client/me'

export function getMe(signal?: AbortSignal) {
  return apiFetch('/api/me', { parse: parseMe, signal })
}

export function signIn(email: string, password: string) {
  return apiFetch('/api/auth/sign-in/email', {
    method: 'POST',
    body: JSON.stringify({ email, password }),
  })
}

export function signOut() {
  return apiFetch('/api/auth/sign-out', { method: 'POST', body: '{}' })
}

type Member = { id: string; userId: string; role: string }

function parseMembers(data: unknown): Member[] {
  if (!data || typeof data !== 'object' || !('members' in data) || !Array.isArray(data.members))
    throw new Error('Invalid members response')
  return data.members.map((member: unknown) => {
    if (!member || typeof member !== 'object') throw new Error('Invalid member')
    const { id, userId, role } = member as Record<string, unknown>
    if (typeof id !== 'string' || typeof userId !== 'string' || typeof role !== 'string')
      throw new Error('Invalid member')
    return { id, userId, role }
  })
}

/** Members of one Organization; the API checks the caller's membership. */
export function getMembers(organizationId: string, signal?: AbortSignal) {
  return apiFetch(`/api/orgs/${encodeURIComponent(organizationId)}/members`, {
    parse: parseMembers,
    signal,
  })
}
