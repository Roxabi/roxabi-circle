import { CONFIG_PATH, isSha } from './deploy-verify'

const MAX_CONFIG_BYTES = 64 * 1024
const CONFIG_DIRS = CONFIG_PATH.split('/')
const CONFIG_FILE = CONFIG_DIRS.pop()!

type JsonReader = (path: string) => Promise<unknown>

function object(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    throw new Error('invalid object')
  return value as Record<string, unknown>
}

function sha(value: unknown): string {
  if (typeof value !== 'string' || !isSha(value)) throw new Error('invalid object SHA')
  return value
}

function treeEntry(
  value: unknown,
  treeSha: string,
  component: string,
): Record<string, unknown> | null {
  const tree = object(value)
  if (tree.sha !== treeSha || tree.truncated !== false || !Array.isArray(tree.tree))
    throw new Error('invalid or truncated tree')
  let match: Record<string, unknown> | null = null
  for (const value of tree.tree) {
    const entry = object(value)
    if (typeof entry.path !== 'string') throw new Error('invalid tree entry')
    if (entry.path !== component) continue
    if (match) throw new Error('duplicate tree entry')
    match = entry
  }
  return match
}

async function readBlob(
  entry: Record<string, unknown>,
  base: string,
  read: JsonReader,
): Promise<string> {
  if (entry.type !== 'blob' || (entry.mode !== '100644' && entry.mode !== '100755'))
    throw new Error('config is not a regular file')
  const { size } = entry
  if (
    typeof size !== 'number' ||
    !Number.isSafeInteger(size) ||
    size < 0 ||
    size > MAX_CONFIG_BYTES
  )
    throw new Error('invalid config size')
  const blobSha = sha(entry.sha)
  const blob = object(await read(`${base}/blobs/${blobSha}`))
  if (
    blob.sha !== blobSha ||
    blob.encoding !== 'base64' ||
    blob.size !== size ||
    typeof blob.content !== 'string'
  )
    throw new Error('invalid blob')
  const encoded = blob.content.replaceAll('\n', '')
  if (encoded.length !== Math.ceil(size / 3) * 4) throw new Error('invalid blob size')
  const bytes = Buffer.from(encoded, 'base64')
  if (bytes.length !== size || bytes.toString('base64') !== encoded)
    throw new Error('invalid blob size or encoding')
  return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
}

/** Read the fixed Product JSON from the deployment commit, never from the checkout. */
export async function readDeployConfig(
  repo: string,
  deploySha: string,
  read: JsonReader,
): Promise<string | null> {
  const base = `repos/${repo}/git`
  const commit = object(await read(`${base}/commits/${deploySha}`))
  if (commit.sha !== deploySha) throw new Error('commit SHA mismatch')
  let treeSha = sha(object(commit.tree).sha)
  for (const dir of CONFIG_DIRS) {
    const entry = treeEntry(await read(`${base}/trees/${treeSha}`), treeSha, dir)
    if (!entry) return null
    if (entry.type !== 'tree' || entry.mode !== '040000')
      throw new Error('path component is not a directory')
    treeSha = sha(entry.sha)
  }
  const entry = treeEntry(await read(`${base}/trees/${treeSha}`), treeSha, CONFIG_FILE)
  return entry ? readBlob(entry, base, read) : null
}
