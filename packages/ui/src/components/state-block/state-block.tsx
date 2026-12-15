import type { ReactNode } from 'react'
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '../ui/empty'
import { Spinner } from '../ui/spinner'

export function StateAnnouncement({ children, label }: { children: string; label?: string }) {
  return (
    <div role="status" aria-label={label} aria-live="polite" aria-atomic="true" className="sr-only">
      {children}
    </div>
  )
}

export function StateRegion({
  label,
  announcement,
  children,
}: {
  label: string
  announcement: string
  children: ReactNode
}) {
  // A modal hides the content container once. Replacements inherit that isolation.
  return (
    <>
      <StateAnnouncement label={label}>{announcement}</StateAnnouncement>
      <div>{children}</div>
    </>
  )
}

export type StateBlockProps = {
  state: 'loading' | 'empty' | 'error' | 'forbidden'
  title: ReactNode
  description?: ReactNode
  icon?: ReactNode
  action?: ReactNode
  className?: string
  announce?: boolean
}

export function StateBlock({
  state,
  title,
  description,
  icon,
  action,
  className,
  announce = true,
}: StateBlockProps) {
  return (
    <Empty className={className}>
      <EmptyHeader>
        {icon || state === 'loading' ? (
          <EmptyMedia variant="icon">
            {icon ?? (
              <Spinner
                aria-hidden="true"
                role="presentation"
                aria-label={undefined}
                className="motion-reduce:animate-none"
              />
            )}
          </EmptyMedia>
        ) : null}
        <div
          className="flex flex-col gap-2"
          role={announce && state === 'error' ? 'alert' : undefined}
        >
          <EmptyTitle>{title}</EmptyTitle>
          {description ? <EmptyDescription>{description}</EmptyDescription> : null}
        </div>
      </EmptyHeader>
      {action ? <EmptyContent>{action}</EmptyContent> : null}
    </Empty>
  )
}
