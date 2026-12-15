import { SortableTableHead as KitSortableTableHead, TableHead } from '@kit/ui'
import { FlexRender, type Header, type RowData } from '@tanstack/react-table'
import { useLocale } from '../lib/locale'
import type { ListTableFeatures } from './list-table'

type SortableHeadProps<T extends RowData> = {
  header: Header<ListTableFeatures, T>
  sortHint: string
  className?: string
}

export function SortableTableHead<T extends RowData>({
  header,
  sortHint,
  className,
}: SortableHeadProps<T>) {
  const { m } = useLocale()
  if (header.isPlaceholder) return <TableHead className={className} />
  const label = <FlexRender header={header} />
  if (!header.column.getCanSort()) return <TableHead className={className}>{label}</TableHead>
  const sorted = header.column.getIsSorted()
  const direction = sorted === 'asc' ? 'ascending' : sorted === 'desc' ? 'descending' : 'none'
  const index = header.column.getSortIndex()
  const priority = sorted ? m.tableSortPriority.replace('{priority}', String(index + 1)) : ''
  const announcement = `${String(header.column.columnDef.header)}: ${sorted === 'asc' ? m.tableSortAscending : sorted === 'desc' ? m.tableSortDescending : m.tableSortNone}${priority ? ` — ${priority}` : ''}`
  return (
    <KitSortableTableHead
      className={className}
      direction={direction}
      primary={index === 0}
      onSort={(event) => header.column.getToggleSortingHandler()?.(event)}
      sortHint={sortHint}
      label={`${String(header.column.columnDef.header)} — ${sortHint}${sorted ? ` — ${announcement}` : ''}`}
      announcement={announcement}
    >
      {label}
    </KitSortableTableHead>
  )
}
