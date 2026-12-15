import { describe, expect, it } from 'vitest'
import {
  appendInstructionRevision,
  listInstructionRevisions,
  readInstructionRevision,
} from './repos'
import { fixtureDefinitions, orgA, orgATitle, orgB, revisionCount, stores } from './test/stores'
import type { InstructionScope } from './types'

const definitions = fixtureDefinitions()

describe.each(stores)('history contracts on %s store', (_, open) => {
  it('accepts UTF-8 byte boundaries and refuses invalid content without writes', async () => {
    const store = open()
    const append = (content: unknown, expectedHeadId: string | null) =>
      appendInstructionRevision(store.d1, {
        scope: orgA,
        expectedHeadId,
        revision: { origin: 'edit', content: content as string },
        actorId: 'actor-1',
        definitions,
      })
    let head: string | null = null
    for (const content of ['a'.repeat(16384), '😀'.repeat(4096), 'é'.repeat(8192)]) {
      const result = await append(content, head)
      expect(result.ok).toBe(true)
      if (!result.ok) throw new Error('expected append')
      head = result.revision.id
      expect(
        await readInstructionRevision(store.d1, { scope: orgA, revisionId: head }),
      ).toMatchObject({ ok: true, revision: { content } })
    }
    for (const content of [
      '',
      'a'.repeat(16385),
      `${'😀'.repeat(4096)}a`,
      `${'é'.repeat(8192)}a`,
      '\ud800',
      '\udc00',
      42,
      null,
    ]) {
      const result = await append(content, head)
      expect(result).toEqual({ ok: false, reason: 'content-invalid' })
      expect(JSON.stringify(result)).not.toContain('marker-')
      expect(revisionCount(store)).toBe(3)
    }
  })

  it('preserves old revisions, handles repeated content and paginates without leaking it', async () => {
    const { d1 } = open()
    const empty = await listInstructionRevisions(d1, { scope: orgA })
    expect(empty).toEqual({ ok: true, headId: null, page: { items: [], nextCursor: null } })
    let head: string | null = null
    const revisions = []
    for (const content of ['marker-first', 'marker-repeat', 'marker-repeat']) {
      const result = await appendInstructionRevision(d1, {
        scope: orgA,
        expectedHeadId: head,
        revision: { origin: 'edit', content },
        actorId: 'actor-1',
        definitions,
      })
      if (!result.ok) throw new Error('expected append')
      revisions.push(result.revision)
      head = result.revision.id
    }
    expect(new Set(revisions.map((r) => r.id)).size).toBe(3)
    expect(
      await readInstructionRevision(d1, { scope: orgA, revisionId: revisions[0]!.id }),
    ).toEqual({ ok: true, revision: { ...revisions[0], content: 'marker-first' } })
    let cursor: string | null = null
    for (const revision of [...revisions].reverse()) {
      const page = await listInstructionRevisions(d1, { scope: orgA, page: { limit: 1, cursor } })
      expect(page.headId).toBe(head)
      expect(page.page.items).toEqual([revision])
      expect(JSON.stringify(page)).not.toContain('marker-')
      cursor = page.page.nextCursor
      if (revision.sequence > 1) expect(cursor).toEqual(expect.any(String))
      else expect(cursor).toBeNull()
    }
    for (const cursor of [
      'garbage',
      Buffer.from(JSON.stringify({ other: 2 })).toString('base64url'),
      Buffer.from(JSON.stringify({ sequence: -1 })).toString('base64url'),
    ]) {
      await expect(
        listInstructionRevisions(d1, { scope: orgA, page: { cursor } }),
      ).rejects.toMatchObject({ code: 'INPUT_INVALID', message: 'INPUT_INVALID' })
    }
  })

  it('isolates organizations and automations, including cross-scope heads', async () => {
    const store = open()
    const append = (scope: InstructionScope, expectedHeadId: string | null) =>
      appendInstructionRevision(store.d1, {
        scope,
        expectedHeadId,
        actorId: 'actor-1',
        revision: { origin: 'edit', content: 'marker-secret' },
        definitions,
      })
    const a = await append(orgA, null)
    if (!a.ok) throw new Error('expected append')
    expect(await append(orgB, a.revision.id)).toEqual({ ok: false, reason: 'head-conflict' })
    const b = await append(orgB, null)
    const title = await append(orgATitle, null)
    if (!(b.ok && title.ok)) throw new Error('expected append')
    expect([a.revision.sequence, b.revision.sequence, title.revision.sequence]).toEqual([1, 1, 1])
    for (const scope of [orgB, orgATitle])
      expect(await readInstructionRevision(store.d1, { scope, revisionId: a.revision.id })).toEqual(
        { ok: false, reason: 'revision-not-found' },
      )
    expect(
      (await listInstructionRevisions(store.d1, { scope: orgB })).page.items.map((row) => row.id),
    ).toEqual([b.revision.id])
    expect(revisionCount(store)).toBe(3)
  })

  it.each([null, 'existing'] as const)(
    'allows one concurrent writer against %s',
    async (initial) => {
      const store = open()
      const append = (expectedHeadId: string | null) =>
        appendInstructionRevision(store.d1, {
          scope: orgA,
          expectedHeadId,
          actorId: 'actor-1',
          revision: { origin: 'edit', content: 'marker-concurrent' },
          definitions,
        })
      let head: string | null = null
      if (initial) {
        const first = await append(null)
        if (!first.ok) throw new Error('expected append')
        head = first.revision.id
      }
      const outcomes = await Promise.all([append(head), append(head)])
      expect(outcomes.filter((result) => result.ok)).toHaveLength(1)
      expect(outcomes.filter((result) => !result.ok)).toEqual([
        { ok: false, reason: 'head-conflict' },
      ])
      expect(revisionCount(store)).toBe(initial ? 2 : 1)
      expect(await append(head)).toEqual({ ok: false, reason: 'head-conflict' })
    },
  )

  it('copies the current default version into distinct immutable revisions', async () => {
    const { d1 } = open()
    const append = (expectedHeadId: string | null, set = definitions) =>
      appendInstructionRevision(d1, {
        scope: orgA,
        expectedHeadId,
        revision: { origin: 'default-copy' },
        actorId: 'actor-1',
        definitions: set,
      })
    const first = await append(null)
    if (!first.ok) throw new Error('expected append')
    const second = await append(first.revision.id)
    if (!second.ok) throw new Error('expected append')
    const third = await append(
      second.revision.id,
      fixtureDefinitions({ version: 'v2', summary: 'marker-default-v2' }),
    )
    if (!third.ok) throw new Error('expected append')
    expect(new Set([first.revision.id, second.revision.id, third.revision.id]).size).toBe(3)
    expect(first.revision).toMatchObject({ origin: 'default-copy', defaultVersion: 'v1' })
    expect(third.revision).toMatchObject({ origin: 'default-copy', defaultVersion: 'v2' })
    expect(
      await readInstructionRevision(d1, { scope: orgA, revisionId: first.revision.id }),
    ).toMatchObject({ revision: { content: 'marker-default-summary-v1' } })
    expect(
      await readInstructionRevision(d1, { scope: orgA, revisionId: third.revision.id }),
    ).toMatchObject({ revision: { content: 'marker-default-v2' } })
    await expect(
      appendInstructionRevision(d1, {
        scope: orgA,
        expectedHeadId: third.revision.id,
        revision: { origin: 'default-copy', content: 'marker-invalid' } as never,
        actorId: 'actor-1',
        definitions,
      }),
    ).rejects.toMatchObject({ code: 'INPUT_INVALID', message: 'INPUT_INVALID' })
  })
})
