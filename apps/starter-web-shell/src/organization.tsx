import type { MeOrg } from '@kit/api-client/me'
import { type QueryClient, useQueryClient } from '@tanstack/react-query'
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react'
import { identity } from './identity/identity'
import { isSessionQuery, useSignedInSession } from './session'

/** Key every Organization-scoped query with its Organization, as the request uses it. */
export function organizationQueryKey(organizationId: string, ...parts: readonly unknown[]) {
  return ['organization', organizationId, ...parts] as const
}

/**
 * Stop and drop every App query except the session. In-flight requests are aborted and
 * their late responses discarded, so no previous-Organization data is shown after a switch.
 */
function discardAppQueries(queryClient: QueryClient) {
  const predicate = ({ queryKey }: { queryKey: readonly unknown[] }) => !isSessionQuery(queryKey)
  void queryClient.cancelQueries({ predicate })
  queryClient.removeQueries({ predicate })
}

function readStoredOrganization(): string | null {
  try {
    return localStorage.getItem(identity.storageKeys.organization)
  } catch {
    return null
  }
}

function storeOrganization(organizationId: string | null) {
  try {
    if (organizationId) localStorage.setItem(identity.storageKeys.organization, organizationId)
    else localStorage.removeItem(identity.storageKeys.organization)
  } catch {
    // Storage may be unavailable; the selection stays in memory.
  }
}

/** Forget the remembered Organization, for example on sign-out. */
export function forgetOrganization() {
  storeOrganization(null)
}

type OrganizationContextValue = {
  organizations: readonly MeOrg[]
  /** The selected membership, or `null` when the user belongs to no active Organization. */
  active: MeOrg | null
  select: (organizationId: string) => void
}

const OrganizationContext = createContext<OrganizationContextValue | null>(null)

/** Tracks the active Organization among the session's active memberships; a stored ID outside them is ignored. */
export function OrganizationProvider({ children }: { children: ReactNode }) {
  const session = useSignedInSession()
  // Organization routes refuse a suspended Organization: only active memberships are selectable.
  const orgs = useMemo(() => session.orgs.filter((org) => org.status === 'active'), [session.orgs])
  const queryClient = useQueryClient()
  const [picked, setPicked] = useState(readStoredOrganization)
  const active = orgs.find((org) => org.id === picked) ?? orgs[0] ?? null
  const activeId = active?.id

  const select = useCallback(
    (organizationId: string) => {
      if (organizationId === activeId || !orgs.some((org) => org.id === organizationId)) return
      // Discard before the state change: the next render never reads previous-Organization data.
      discardAppQueries(queryClient)
      storeOrganization(organizationId)
      setPicked(organizationId)
    },
    [activeId, orgs, queryClient],
  )

  useEffect(() => {
    // A session refetch can remove the active membership: drop the data of every other Organization.
    const predicate = ({ queryKey }: { queryKey: readonly unknown[] }) =>
      queryKey[0] === 'organization' && queryKey[1] !== activeId
    void queryClient.cancelQueries({ predicate })
    queryClient.removeQueries({ predicate })
  }, [activeId, queryClient])

  const value = useMemo(() => ({ organizations: orgs, active, select }), [orgs, active, select])
  return <OrganizationContext.Provider value={value}>{children}</OrganizationContext.Provider>
}

export function useOrganization(): OrganizationContextValue {
  const context = useContext(OrganizationContext)
  if (!context) throw new Error('useOrganization must be used within OrganizationProvider')
  return context
}

/** The active Organization; call only where the shell has one (its page outlet). */
export function useActiveOrganization(): MeOrg {
  const { active } = useOrganization()
  if (!active) throw new Error('useActiveOrganization requires an active Organization')
  return active
}
