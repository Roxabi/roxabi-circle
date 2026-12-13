import type { ReactNode } from 'react'
import { ToggleGroup, ToggleGroupItem } from '../ui/toggle-group'

export type SegmentedControlProps = {
  label: string
  value: string
  onValueChange: (value: string) => void
  onReselect?: (value: string) => void
  items: readonly { value: string; label: ReactNode; disabled?: boolean }[]
  className?: string
}

export function SegmentedControl({
  label,
  value,
  onValueChange,
  onReselect,
  items,
  className,
}: SegmentedControlProps) {
  return (
    <ToggleGroup
      aria-label={label}
      value={[value]}
      onValueChange={(next) => {
        if (next[0] !== undefined) onValueChange(next[0])
        else onReselect?.(value)
      }}
      variant="outline"
      spacing={0}
      className={className}
    >
      {items.map((item) => (
        <ToggleGroupItem key={item.value} value={item.value} disabled={item.disabled}>
          {item.label}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  )
}
