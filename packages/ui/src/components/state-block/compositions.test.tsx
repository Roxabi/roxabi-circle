import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { expect, it, vi } from 'vitest'
import { ConfirmationDialog } from '../confirmation-dialog/confirmation-dialog'
import { SegmentedControl } from '../segmented-control/segmented-control'
import { SortableTableHead } from '../sortable-table-head/sortable-table-head'
import { StateBlock } from './state-block'

function SortExample() {
  const [sorted, setSorted] = useState(false)
  return (
    <table>
      <thead>
        <tr>
          <SortableTableHead
            direction={sorted ? 'ascending' : 'none'}
            sortHint="Sort"
            announcement={sorted ? 'Name sorted ascending' : ''}
            onSort={() => setSorted(!sorted)}
          >
            Name
          </SortableTableHead>
        </tr>
      </thead>
    </table>
  )
}

function DialogExample({
  action,
  initiallyOpen = false,
}: {
  action: () => void | Promise<void>
  initiallyOpen?: boolean
}) {
  const [open, setOpen] = useState(initiallyOpen)
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Open
      </button>
      <ConfirmationDialog
        open={open}
        onOpenChange={setOpen}
        title="Confirm"
        description="Are you sure?"
        labels={{ confirm: 'Confirm', cancel: 'Cancel', pending: 'Working' }}
        onConfirm={action}
        onError={() => {}}
      />
    </>
  )
}

function SegmentsExample() {
  const [value, setValue] = useState('one')
  return (
    <SegmentedControl
      label="Filter"
      value={value}
      onValueChange={setValue}
      items={[
        { value: 'one', label: 'One' },
        { value: 'two', label: 'Two' },
      ]}
    />
  )
}

it.each(['loading', 'empty', 'error', 'forbidden'] as const)('announces the %s state', (state) => {
  render(<StateBlock state={state} title={state} />)
  expect(screen.getByRole(state === 'error' ? 'alert' : 'status')).toHaveTextContent(state)
})

it('sorts by keyboard and announces the new direction', async () => {
  const user = userEvent.setup()
  render(<SortExample />)
  await user.tab()
  await user.keyboard('{Enter}')
  expect(screen.getByRole('columnheader')).toHaveAttribute('aria-sort', 'ascending')
  expect(screen.getByText('Name sorted ascending')).toHaveAttribute('aria-live', 'polite')
})

it('moves focus into the dialog, cancels safely and restores focus', async () => {
  const user = userEvent.setup()
  const action = vi.fn()
  render(<DialogExample action={action} />)
  const opener = screen.getByRole('button', { name: 'Open' })
  await user.click(opener)
  const dialog = screen.getByRole('alertdialog')
  await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true))
  await user.keyboard('{Escape}')
  await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
  expect(opener).toHaveFocus()
  expect(action).not.toHaveBeenCalled()
})

it('runs confirmation only once while pending and closes on success', async () => {
  const user = userEvent.setup()
  let finish: () => void = () => {}
  const promise = new Promise<void>((resolve) => {
    finish = resolve
  })
  const action = vi.fn(() => promise)
  render(<DialogExample action={action} initiallyOpen />)
  await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Confirm' }))
  expect(screen.getByRole('button', { name: 'Working' })).toBeDisabled()
  expect(action).toHaveBeenCalledTimes(1)
  finish()
  await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
})

it('keeps one segment selected and navigates with arrow keys', async () => {
  const user = userEvent.setup()
  render(<SegmentsExample />)
  const one = screen.getByRole('button', { name: 'One' })
  const two = screen.getByRole('button', { name: 'Two' })
  await user.click(one)
  expect(one).toHaveAttribute('aria-pressed', 'true')
  await user.keyboard('{ArrowRight}')
  expect(two).toHaveFocus()
  await user.keyboard(' ')
  expect(two).toHaveAttribute('aria-pressed', 'true')
  expect(one).toHaveAttribute('aria-pressed', 'false')
})
