import { HttpError } from '@kit/api-client'
import { ThemeProvider, TooltipProvider } from '@kit/ui'
import { QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { RouterProvider } from '@tanstack/react-router'
import { identity } from './identity/identity'
import { LocaleProvider } from './messages'
import type { createAppRouter } from './router'
import { isSessionQuery, sessionQueryKey } from './session'

/** Client errors other than 408 and 429 are final; other failures get one retry. */
function shouldRetry(failureCount: number, error: unknown) {
  if (error instanceof HttpError && error.status < 500 && ![408, 429].includes(error.status))
    return false
  return failureCount < 1
}

export function createAppQueryClient() {
  const queryClient: QueryClient = new QueryClient({
    queryCache: new QueryCache({
      onError: (error, query) => {
        // An expired session surfaces on any query: recheck it so the shell returns to sign-in.
        if (error instanceof HttpError && error.status === 401 && !isSessionQuery(query.queryKey))
          void queryClient.invalidateQueries({ queryKey: sessionQueryKey })
      },
    }),
    defaultOptions: { queries: { retry: shouldRetry } },
  })
  return queryClient
}

export function App({
  router,
  queryClient,
}: {
  router: ReturnType<typeof createAppRouter>
  queryClient: QueryClient
}) {
  return (
    <ThemeProvider storageKey={identity.storageKeys.theme}>
      <LocaleProvider>
        <QueryClientProvider client={queryClient}>
          <TooltipProvider>
            <RouterProvider router={router} />
          </TooltipProvider>
        </QueryClientProvider>
      </LocaleProvider>
    </ThemeProvider>
  )
}
