import assert from 'node:assert/strict'
import { readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { run, tempDir } from './self-test'

type AlertStep = {
  id?: string
  if?: string
  run?: string
  uses?: string
  with?: Record<string, string>
}
type Context = { [name: string]: string | boolean | Context }
type Artifact = { name: string; expired: boolean; workflow_run: { id: number } }

const GH = `#!/bin/bash
set -eu
printf '%s\n' "$2" >> "$CALLS"
case "$*" in
  "api repos/example/product/actions/artifacts?name=$MARKER&per_page=100")
    [[ "$ARTIFACTS" != unavailable ]] || exit 1
    printf '%s\n' "$ARTIFACTS" ;;
  "api repos/example/product/actions/runs/$GITHUB_RUN_ID")
    echo '{"workflow_id":5}' ;;
  "api repos/example/product/actions/runs/10")
    echo '{"workflow_id":5,"event":"workflow_run"}' ;;
  "api repos/example/product/actions/runs/11")
    echo '{"workflow_id":5,"event":"workflow_dispatch"}' ;;
  "api repos/example/product/actions/runs/12")
    echo '{"workflow_id":6,"event":"workflow_run"}' ;;
  *) exit 2 ;;
esac
`

const CURL = `#!/bin/bash
set -eu
cat >/dev/null
printf 'post\n' >> "$CALLS"
printf '%s\n' "$SLACK_RESPONSE"
`

export function deployAlertCases(
  steps: AlertStep[],
  group: string,
  evaluate: (condition: string, context: Context) => string,
) {
  const tmp = tempDir('verify-alert-')
  const marker = `deploy-verify-alert-main-${'c'.repeat(40)}`
  const outputs = join(tmp, 'outputs')
  const calls = join(tmp, 'calls')
  const file = join(tmp, 'alert.txt')
  const fixtureCredential = crypto.randomUUID()
  const artifact = (id: number, expired = false): Artifact => ({
    name: marker,
    expired,
    workflow_run: { id },
  })
  const list = (...artifacts: Artifact[]) => JSON.stringify({ artifacts })
  const record = steps.find(({ uses }) => uses?.startsWith('actions/upload-artifact@'))?.if
  assert.ok(record, 'the alert job must conditionally record a marker')

  function slot(runId: string, name: string, pinned = '') {
    return evaluate(group, {
      github: { run_id: runId },
      inputs: { branch: 'main', expected_sha: pinned },
      needs: { verify: { outputs: { marker: name } } },
    })
  }

  function alert(runId: string, artifacts: string, pinned = '', slackResponse = '{"ok":true}') {
    writeFileSync(calls, '')
    const context: Context = { handoff: { outputs: { alert: 'true', marker } } }
    for (const { id, if: condition, run: script } of steps) {
      if (!id || id === 'handoff' || !script) continue
      if (
        condition &&
        evaluate(condition, { steps: context, inputs: { expected_sha: pinned } }) !== 'true'
      )
        continue
      writeFileSync(outputs, '')
      const result = run('bash', ['-e', '-o', 'pipefail', '-c', script], {
        cwd: tmp,
        env: {
          PATH: `${tmp}:/usr/bin:/bin`,
          HOME: tmp,
          GITHUB_REPOSITORY: 'example/product',
          GITHUB_RUN_ID: runId,
          GITHUB_OUTPUT: outputs,
          CHANNEL: 'fixture-channel',
          SLACK_BOT_TOKEN: fixtureCredential,
          SLACK_RESPONSE: slackResponse,
          ALERT_FILE: file,
          ARTIFACTS: artifacts,
          CALLS: calls,
          MARKER: marker,
        },
      })
      assert.equal(result.code, 0, result.stdout || result.stderr)
      context[id] = {
        outputs: Object.fromEntries(
          readFileSync(outputs, 'utf8')
            .trim()
            .split('\n')
            .filter(Boolean)
            .map((line) => line.split('=')),
        ),
      }
    }
    const log = readFileSync(calls, 'utf8').trim().split('\n')
    return {
      posts: log.filter((line) => line === 'post').length,
      log,
      recorded: evaluate(record!, { steps: context, github: { event_name: 'workflow_run' } }),
    }
  }

  try {
    writeFileSync(file, 'fixture alert')
    writeFileSync(join(tmp, 'gh'), GH, { mode: 0o755 })
    writeFileSync(join(tmp, 'curl'), CURL, { mode: 0o755 })
    const jq = Bun.which('jq')
    assert.ok(jq, 'the alert workflow needs jq')
    symlinkSync(jq, join(tmp, 'jq'))
    // Shell policy runs on Ubuntu; local macOS tests need no real timeout for synthetic replies.
    const timeout = Bun.which('timeout') ?? Bun.which('gtimeout')
    if (timeout) symlinkSync(timeout, join(tmp, 'timeout'))
    else writeFileSync(join(tmp, 'timeout'), '#!/bin/bash\nshift\nexec "$@"\n', { mode: 0o755 })
    const download = steps.find(({ id }) => id === 'download')
    for (const attempt of ['1', '2']) {
      const context = {
        needs: { verify: { outputs: { artifact_id: '42' } } },
        github: { run_attempt: attempt },
      }
      assert.equal(
        evaluate(download?.with?.['artifact-ids'] ?? '', context),
        '42',
        `attempt ${attempt} must download the producer's handoff`,
      )
    }
    const firstSlot = slot('10', marker)
    assert.equal(slot('20', marker), firstSlot, 'the same branch and SHA must serialize')
    assert.notEqual(slot('20', `deploy-verify-alert-main-${'d'.repeat(40)}`), firstSlot)
    assert.notEqual(slot('20', marker, 'c'.repeat(40)), firstSlot)
    // Both verifications already requested an alert. The first alert job's successful post and
    // marker come after the second verification, but before its alert job gets the slot.
    const first = alert('10', list())
    assert.equal(first.posts, 1)
    assert.equal(first.recorded, 'true')
    assert.equal(alert('20', list(artifact(10))).posts, 0, 'a stale handoff must not repost')
    assert.equal(alert('20', list(artifact(10, true), artifact(11), artifact(12))).posts, 1)
    assert.equal(alert('20', 'unavailable').posts, 1, 'a lookup failure must not hide an alert')
    const pinned = alert('20', list(artifact(10)), 'c'.repeat(40))
    assert.deepEqual(pinned.log, ['post'], 'a pinned check posts without reading prior markers')
    const notPosted = alert('10', list(), '', '{"ok":false,"error":"fixture_error"}')
    assert.equal(
      notPosted.recorded,
      'false',
      'a failed post must leave the later job free to retry',
    )
    assert.equal(alert('20', list()).posts, 1)
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
}
