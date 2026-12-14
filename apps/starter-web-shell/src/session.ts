import type { MeResponse } from '@kit/api-client/me'
import { type QueryClient, type QueryKey, useQuery } from '@tanstack/react-query'
import { getMe } from './api'

/** The session query survives Organization switches; every other query is App data. */
export const sessionQueryKey = ['session'] as const

export function isSessionQuery(queryKey: QueryKey) {
  return queryKey[0] === sessionQueryKey[0]
}

export function useSession() {
  return useQuery({
    queryKey: sessionQueryKey,
    queryFn: ({ signal }) => getMe(signal),
    retry: false,
  })
}

/** The signed-in identity; call only below the shell's session gate. */
export function useSignedInSession(): MeResponse {
  const { data } = useSession()
  if (!data) throw new Error('useSignedInSession must be used below the session gate')
  return data
}

/**
 * Drop every cached query when the signed-in user changes. Cancellation is synchronous:
 * responses still in flight are discarded and never reach the cache.
 */
export function resetSession(queryClient: QueryClient) {
  void queryClient.cancelQueries()
  queryClient.clear()
}
