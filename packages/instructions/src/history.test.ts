import { describe, expect, it } from 'vitest'
import {
  appendInstructionRevision,
  listInstructionRevisions,
  readInstructionRevision,
} from './repos'
import { fixtureDefinitions, orgA, orgB, revisionCount, stores } from './test/stores'

const definitions = fixtureDefinitions()

describe.each(stores)('instruction history on a %s store', (_, open) => {
  it('appends r1 against null, refuses a second writer, appends r2 against r1 (D10 step 3)', async () => {
    const { d1, sqlite } = open()
    const append = (expectedHeadId: string | null, content: string) =>
      appendInstructionRevision(d1, {
        scope: orgA,
        expectedHeadId,
        revision: { origin: 'edit', content },
        actorId: 'actor-1',
        definitions,
      })

    const r1 = await append(null, 'marker-r1')
    expect(r1).toMatchObject({
      ok: true,
      revision: { sequence: 1, parentId: null, origin: 'edit', defaultVersion: null },
    })
    if (!r1.ok) throw new Error('r1')
    expect(await append(null, 'marker-second-writer')).toEqual({
      ok: false,
      reason: 'head-conflict',
    })
    const r2 = await append(r1.revision.id, 'marker-r2')
    expect(r2).toMatchObject({ ok: true, revision: { sequence: 2, parentId: r1.revision.id } })
    if (!r2.ok) throw new Error('r2')
    expect(revisionCount({ d1, sqlite })).toBe(2)

    const listed = await listInstructionRevisions(d1, { scope: orgA })
    expect(listed.headId).toBe(r2.revision.id)
    expect(listed.page.items.map((item) => item.id)).toEqual([r2.revision.id, r1.revision.id])
    expect(listed.page.nextCursor).toBeNull()
    expect(JSON.stringify(listed)).not.toContain('marker')

    expect(await readInstructionRevision(d1, { scope: orgA, revisionId: r1.revision.id })).toEqual({
      ok: true,
      revision: { ...r1.revision, content: 'marker-r1' },
    })
    expect(await readInstructionRevision(d1, { scope: orgB, revisionId: r1.revision.id })).toEqual({
      ok: false,
      reason: 'revision-not-found',
    })
  })
})
