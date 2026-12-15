import { Button, CommandPalette, type CommandSource } from '@kit/ui'
import { useQueryClient } from '@tanstack/react-query'
import { SearchIcon } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { apiFetch } from '../lib/api'
import { useLocale } from '../lib/locale'
import type { NotesResponse } from '../lib/notes'
import type { ShellMode } from './app-shell'

export function ShellCommandPalette({
  mode,
  delegated,
  onNavigate,
}: {
  mode: ShellMode
  delegated: boolean
  onNavigate: (href: string) => void
}) {
  const { locale, m } = useLocale()
  const queryClient = useQueryClient()
  const [open, setOpen] = useState(false)
  const notesKey = useMemo(
    () => ['notes', 'palette', { mode, delegated, id: crypto.randomUUID() }] as const,
    [mode, delegated],
  )

  useEffect(() => {
    return () => queryClient.removeQueries({ queryKey: notesKey, exact: true })
  }, [queryClient, notesKey])

  function changeOpen(next: boolean) {
    if (!next) queryClient.removeQueries({ queryKey: notesKey, exact: true })
    setOpen(next)
  }

  const sources = useMemo<readonly CommandSource[]>(() => {
    if (mode === 'admin') {
      return [
        {
          id: 'navigation',
          label: m.navAdmin,
          commands: [
            { id: 'home', label: m.navAdminHome, href: '/admin' },
            { id: 'orgs', label: m.navOrgs, href: '/admin/orgs' },
            { id: 'users', label: m.navUsers, href: '/admin/users' },
          ],
        },
      ]
    }

    const tasks = { id: 'tasks', label: m.navTasks, href: '/app/tasks' }
    return [
      {
        id: 'navigation',
        label: m.navApp,
        commands: delegated
          ? [tasks]
          : [
              { id: 'home', label: m.navAppHome, href: '/app' },
              { id: 'notes', label: m.navNotes, href: '/app/notes' },
              { id: 'items', label: m.navItems, href: '/app/items' },
              tasks,
            ],
      },
      ...(!delegated
        ? [
            {
              id: 'notes',
              label: m.notes,
              async search(query: string, { signal }: { signal: AbortSignal }) {
                if (!query) return []
                const cancel = () => {
                  void queryClient.cancelQueries({ queryKey: notesKey, exact: true })
                }
                signal.addEventListener('abort', cancel, { once: true })
                let response: NotesResponse
                try {
                  response = await queryClient.fetchQuery({
                    queryKey: notesKey,
                    queryFn: ({ signal: querySignal }) =>
                      apiFetch<NotesResponse>('/api/notes', { signal: querySignal }),
                    staleTime: Infinity,
                    retry: false,
                  })
                } finally {
                  signal.removeEventListener('abort', cancel)
                }
                const needle = query.toLowerCase()
                const reveal = crypto.randomUUID()
                return response.notes
                  .filter(
                    ({ title, body }) =>
                      title.toLowerCase().includes(needle) || body.toLowerCase().includes(needle),
                  )
                  .map(({ id, title }) => ({
                    id,
                    label: title,
                    href: `/app/notes?${new URLSearchParams({ noteId: JSON.stringify(id), reveal })}`,
                  }))
              },
            },
          ]
        : []),
    ]
  }, [m, mode, delegated, queryClient, notesKey])

  return (
    <>
      <Button
        type="button"
        size="icon-sm"
        variant="ghost"
        className="ml-auto"
        aria-label={m.paletteTitle}
        onClick={() => setOpen(true)}
      >
        <SearchIcon aria-hidden="true" />
      </Button>
      <CommandPalette
        open={open}
        onOpenChange={changeOpen}
        sources={sources}
        messages={{
          title: m.paletteTitle,
          close: m.paletteClose,
          placeholder: m.palettePlaceholder,
          results: m.paletteResults,
          group: m.paletteGroup,
          empty: m.paletteEmpty,
          loading: m.loading,
          error: m.loadFailed,
          retry: m.retry,
          resultCount: (count) =>
            count === 1
              ? m.paletteOneResult
              : m.paletteManyResults.replace('{count}', String(count)),
          sourceStatus: (label, status) => `${label}${locale === 'fr' ? '\u00a0' : ''}: ${status}`,
        }}
        onNavigate={onNavigate}
      />
    </>
  )
}
