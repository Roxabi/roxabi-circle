import assert from 'node:assert/strict'
import { copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { gateFlags } from './create-product-process'

/**
 * Checks a generated Product API's migration journal (ADR-0008 D2, D4). The Kit starter's files keep
 * their names and bytes; the only additions are those `kit-schema-sync --modules core,audit` appends
 * to a copy of the starter; the manifest records them and matches the live catalog.
 * `bun` runs Bun from `tree` with the given arguments and throws on failure.
 */
export async function checkProductMigrations(
  tree: string,
  api: string,
  scratch: string,
  bun: (args: string[]) => Promise<unknown>,
) {
  const starter = join(tree, 'apps/starter-api')
  const product = join(tree, api)
  const expected = join(scratch, 'expected-api')
  mkdirSync(expected, { recursive: true })
  cpSync(join(starter, 'migrations'), join(expected, 'migrations'), { recursive: true })
  copyFileSync(
    join(starter, 'kit-schema-manifest.json'),
    join(expected, 'kit-schema-manifest.json'),
  )
  const sync = [...gateFlags, 'scripts/kit/kit-schema-sync.ts', '--modules', 'core,audit']
  await bun([...sync, '--app', expected])
  await bun([...sync, '--app', api, '--check'])
  const journal = (dir: string) => readdirSync(join(dir, 'migrations')).sort()
  const read = (dir: string, name: string) => {
    const file = join(dir, 'migrations', name)
    return existsSync(file) ? readFileSync(file) : undefined
  }
  for (const name of journal(starter)) {
    const kit = read(starter, name)
    assert.ok(kit && read(product, name)?.equals(kit), `${api}: Kit migration ${name} not kept`)
  }
  const names = journal(expected)
  assert.deepEqual(journal(product), names, `${api}: migrations differ from the core,audit sync`)
  for (const name of names) {
    const want = read(expected, name)
    assert.ok(want && read(product, name)?.equals(want), `${api}: migration ${name} bytes`)
  }
  const [synced, generated] = [expected, product].map((dir) =>
    JSON.parse(readFileSync(join(dir, 'kit-schema-manifest.json'), 'utf8')),
  )
  assert.deepEqual(synced.sets, ['audit', 'core'], `${api}: schema sets other than core,audit`)
  assert.deepEqual(generated, { ...synced, app: api }, `${api}: kit-schema manifest`)
}
