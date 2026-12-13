// Exercise the documented local onboarding without reusing a running server.
import { type ChildProcess, execFileSync, spawn } from 'node:child_process'
import { copyFileSync, existsSync, readFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { constants } from 'node:os'
import { join, resolve } from 'node:path'
import { assertQuickstart, descendantGroups } from './lib/quickstart-contract'

const root = resolve(import.meta.dirname, '../..')
type Running = { child: ChildProcess; done: Promise<number>; exited: boolean; groups: Set<number> }
const children = new Set<Running>()
let interrupted: NodeJS.Signals | undefined

function collectGroups(running: Running) {
  if (!running.child.pid) return
  const processes = execFileSync('ps', ['-axo', 'pid=,ppid=,pgid='], { encoding: 'utf8' })
  for (const group of descendantGroups(processes, running.child.pid)) running.groups.add(group)
}

function killGroup(running: Running, signal: NodeJS.Signals) {
  collectGroups(running)
  for (const group of running.groups) {
    try {
      process.kill(-group, signal)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error
    }
  }
}

function launch(args: string[]): Running {
  const child = spawn('bun', args, { cwd: root, detached: true, stdio: 'inherit' })
  const { promise, resolve: finishPromise } = Promise.withResolvers<number>()
  const running: Running = { child, done: promise, exited: false, groups: new Set() }
  // Keep the task groups even if Turbo exits and its children are reparented.
  const monitor = setInterval(() => collectGroups(running), 250)
  children.add(running)
  function finish(code: number) {
    if (running.exited) return
    running.exited = true
    clearInterval(monitor)
    killGroup(running, 'SIGTERM')
    killGroup(running, 'SIGKILL')
    children.delete(running)
    finishPromise(code)
  }
  child.once('error', (error) => {
    console.error(error)
    finish(127)
  })
  child.once('exit', (code, signal) =>
    finish(code ?? (signal ? 128 + constants.signals[signal] : 1)),
  )
  return running
}

async function run(args: string[]) {
  if (interrupted) throw new Error(`Interrupted by ${interrupted}`)
  const code = await launch(args).done
  if (code !== 0 || interrupted) throw new Error(`bun ${args.join(' ')} failed (${code})`)
}

async function freePort(port: number) {
  const server = createServer()
  const { promise, resolve: done, reject } = Promise.withResolvers<void>()
  server.once('error', () => reject(new Error(`port ${port} is already in use`)))
  server.listen(port, '127.0.0.1', () => server.close((error) => (error ? reject(error) : done())))
  await promise
}

async function ready(url: string, server: Running) {
  const deadline = Date.now() + 90_000
  while (Date.now() < deadline) {
    if (server.exited || interrupted) throw new Error(`dev exited before ${url} was ready`)
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(2000) })
      if (response.ok && !server.exited) return
    } catch {
      // The server is still starting.
    }
    await Bun.sleep(200)
  }
  throw new Error(`timed out waiting for ${url}`)
}

async function main() {
  const onInt = () => interrupt('SIGINT')
  const onTerm = () => interrupt('SIGTERM')
  function interrupt(signal: NodeJS.Signals) {
    interrupted ??= signal
    for (const running of children) killGroup(running, 'SIGTERM')
  }
  process.on('SIGINT', onInt).on('SIGTERM', onTerm)
  try {
    const readme = readFileSync(join(root, 'README.md'), 'utf8')
    assertQuickstart(readme)
    await freePort(8787)
    await freePort(5173)
    await run(['install'])
    const vars = join(root, 'apps/example-api/.dev.vars')
    if (!existsSync(vars)) copyFileSync(`${vars}.example`, vars)
    await run(['run', 'db:migrate'])
    await run(['run', 'db:seed'])
    const dev = launch(['run', 'dev'])
    await ready('http://127.0.0.1:8787/health', dev)
    await ready('http://127.0.0.1:5173/', dev)
    const credentials = readme.match(/Sign in with `([^`]+)` \/ `([^`]+)`/)
    if (!credentials) throw new Error('README sign-in credentials not found')
    const response = await fetch('http://127.0.0.1:5173/api/auth/sign-in/email', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'http://127.0.0.1:5173' },
      body: JSON.stringify({ email: credentials[1], password: credentials[2] }),
      signal: AbortSignal.timeout(10_000),
    })
    if (!(response.ok && response.headers.get('set-cookie'))) {
      throw new Error(`sign-in through the web proxy failed (${response.status})`)
    }
    if (dev.exited) throw new Error('dev exited during sign-in')
    console.log('quickstart: API, web and proxy sign-in OK')
  } finally {
    const active = [...children]
    for (const running of active) killGroup(running, 'SIGTERM')
    await Bun.sleep(200)
    for (const running of active) killGroup(running, 'SIGKILL')
    await Promise.all(active.map(({ done }) => done))
    process.off('SIGINT', onInt)
    process.off('SIGTERM', onTerm)
  }
}

try {
  await main()
} catch (error) {
  console.error(error)
  process.exitCode = 1
}
