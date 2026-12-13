import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, it, vi } from 'vitest'
import { apiFetch } from '../lib/api'
import { en } from '../messages/en'
import { createApiDispatcher } from '../test/api-mock'
import { renderWithAppProviders } from '../test/render'
import { NotesPage } from './notes'

vi.mock('@tanstack/react-router', async () => ({
  ...(await vi.importActual<typeof import('@tanstack/react-router')>('@tanstack/react-router')),
  useSearch: () => ({}),
}))
vi.mock('../lib/api', async () => ({
  ...(await vi.importActual<typeof import('../lib/api')>('../lib/api')),
  apiFetch: vi.fn(),
}))

beforeEach(() => localStorage.setItem('kit.locale', 'en'))

it('returns focus to the create control after deleting the last note', async () => {
  const user = userEvent.setup()
  let deleted = false
  vi.mocked(apiFetch).mockImplementation(
    createApiDispatcher()
      .on('GET', '/api/notes', () => ({
        notes: deleted ? [] : [{ id: 'n1', title: 'Only note', body: '', createdAt: 1 }],
      }))
      .on('DELETE', '/api/notes/n1', () => {
        deleted = true
        return {}
      }).fetch,
  )
  renderWithAppProviders(<NotesPage />)
  await screen.findByText('Only note')
  const create = screen.getByRole('button', { name: en.createNote })
  const row = screen.getByRole('row', { name: /Only note/ })
  await user.click(within(row).getByRole('button', { name: en.delete }))
  await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: en.delete }))
  await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
  expect(screen.queryByRole('row', { name: /Only note/ })).not.toBeInTheDocument()
  expect(create).toHaveFocus()
})
