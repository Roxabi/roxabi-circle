import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react'
import type { MouseEventHandler, ReactNode } from 'react'
import { TableHead } from '../ui/table'

export type SortableTableHeadProps = {
  children: ReactNode
  direction: 'ascending' | 'descending' | 'none'
  primary?: boolean
  onSort: MouseEventHandler<HTMLButtonElement>
  sortHint: string
  label?: string
  announcement: string
  className?: string
}

export function SortableTableHead({
  children,
  direction,
  primary = true,
  onSort,
  sortHint,
  label,
  announcement,
  className,
}: SortableTableHeadProps) {
  const Icon =
    direction === 'ascending' ? ArrowUp : direction === 'descending' ? ArrowDown : ArrowUpDown
  return (
    <TableHead
      className={className}
      aria-sort={primary && direction !== 'none' ? direction : undefined}
    >
      <button
        type="button"
        className="inline-flex items-center gap-1 font-medium hover:text-foreground"
        onClick={onSort}
        title={sortHint}
        aria-label={label}
      >
        {children}
        <Icon className="size-3.5 opacity-70" aria-hidden />
      </button>
      {/* Implicit polite status keeps the table inside the modal's background mask. */}
      <span className="sr-only" role="status" aria-atomic="true">
        {announcement}
      </span>
    </TableHead>
  )
}
