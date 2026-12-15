import { Button, buttonVariants, StateBlock } from '@kit/ui'
import { type ErrorComponentProps, Link, useRouter } from '@tanstack/react-router'
import { FileQuestion } from 'lucide-react'
import type { ReactNode } from 'react'
import { useLocale } from '../messages'

/** Centers a state block; inside the shell it fills the page area, alone it fills the screen. */
function StatePage({ children, fullScreen }: { children: ReactNode; fullScreen?: boolean }) {
  return (
    <div
      className={
        fullScreen
          ? 'flex min-h-svh items-center justify-center p-6'
          : 'flex flex-1 items-center justify-center py-12'
      }
    >
      {children}
    </div>
  )
}

export function LoadingPage({ fullScreen = true }: { fullScreen?: boolean }) {
  const { m } = useLocale()
  return (
    <StatePage fullScreen={fullScreen}>
      <div role="status" aria-live="polite">
        <StateBlock state="loading" title={m.loadingTitle} />
      </div>
    </StatePage>
  )
}

/** Shown when the session cannot be loaded for a reason other than sign-out. */
export function SessionErrorPage({ onRetry }: { onRetry: () => void }) {
  const { m } = useLocale()
  return (
    <StatePage fullScreen>
      <StateBlock
        state="error"
        title={m.sessionErrorTitle}
        description={m.sessionErrorDescription}
        action={
          <Button type="button" onClick={onRetry}>
            {m.retry}
          </Button>
        }
      />
    </StatePage>
  )
}

/** Router error boundary. Error details stay out of the page; the console keeps them. */
export function ErrorPage({ reset }: ErrorComponentProps) {
  const { m } = useLocale()
  const router = useRouter()
  return (
    <StatePage>
      <StateBlock
        state="error"
        title={m.errorTitle}
        description={m.errorDescription}
        action={
          <div className="flex flex-wrap justify-center gap-2">
            <Button
              type="button"
              onClick={() => {
                reset()
                void router.invalidate()
              }}
            >
              {m.retry}
            </Button>
            <Link to="/" className={buttonVariants({ variant: 'outline' })}>
              {m.goHome}
            </Link>
          </div>
        }
      />
    </StatePage>
  )
}

export function NotFoundPage() {
  const { m } = useLocale()
  return (
    <StatePage fullScreen>
      <StateBlock
        state="empty"
        icon={<FileQuestion aria-hidden="true" />}
        title={<h1>{m.notFoundTitle}</h1>}
        description={m.notFoundDescription}
        action={
          <Link to="/" className={buttonVariants()}>
            {m.goHome}
          </Link>
        }
      />
    </StatePage>
  )
}
