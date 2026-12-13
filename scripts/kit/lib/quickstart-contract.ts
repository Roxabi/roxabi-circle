const commands = [
  'bun install',
  'cp apps/example-api/.dev.vars.example apps/example-api/.dev.vars',
  'bun run db:migrate',
  'bun run db:seed',
  'bun run dev',
].join('\n')

export function assertQuickstart(readme: string) {
  const blocks = [...readme.matchAll(/^```bash\r?\n([\s\S]*?)^```[ \t]*$/gm)]
    .map((match) => match[1]?.replaceAll('\r\n', '\n').trim())
    .filter((block) => block?.split('\n').includes('bun run dev'))
  if (blocks.length !== 1 || blocks[0] !== commands) {
    throw new Error('README quickstart commands do not match the smoke sequence')
  }
}

// ps -axo pid=,ppid=,pgid= is supported on Linux and macOS.
export function descendantGroups(processes: string, rootPid: number): Set<number> {
  const rows = processes
    .trim()
    .split('\n')
    .map((line) => line.trim().split(/\s+/).map(Number))
  const descendants = new Set([rootPid])
  const groups = new Set([rootPid])
  let changed = true
  while (changed) {
    changed = false
    for (const [pid, parent, group] of rows) {
      if (pid && parent && group && descendants.has(parent) && !descendants.has(pid)) {
        descendants.add(pid)
        groups.add(group)
        changed = true
      }
    }
  }
  return groups
}
