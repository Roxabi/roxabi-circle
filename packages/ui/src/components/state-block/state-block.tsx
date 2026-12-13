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
    <Empty
      className={className}
      role={announce ? (state === 'error' ? 'alert' : 'status') : undefined}
    >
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
        <EmptyTitle>{title}</EmptyTitle>
        {description ? <EmptyDescription>{description}</EmptyDescription> : null}
      </EmptyHeader>
      {action ? <EmptyContent>{action}</EmptyContent> : null}
    </Empty>
  )
}
