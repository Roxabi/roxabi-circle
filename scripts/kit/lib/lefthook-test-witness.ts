export function lengthWitness(tail: string, after = 'process.exit(0)'): string {
  const shell = `
test "$QG_FILE_MODE" = staged
test "$(git diff --cached --name-status)" = "$(printf 'D\\tgone.txt')"
env -u GIT_INDEX_FILE -u GIT_DIR -u GIT_WORK_TREE git add concurrent.txt
${tail}`
  return `const check = Bun.spawn(['bash', '-ec', ${JSON.stringify(shell)}], {
  stdin: 'inherit', stdout: 'inherit', stderr: 'inherit',
});
const status = await check.exited;
if (status) process.exit(status);
${after}
`
}

export const waitForSignal = `
for (const [signal, status] of Object.entries({
  SIGHUP: 129, SIGINT: 130, SIGTERM: 143, SIGQUIT: 131, SIGPIPE: 141,
})) process.once(signal, () => process.exit(status));
const marker = process.env.HOOK_SIGNAL_READY;
await Bun.write(marker + '.tmp', process.cwd() + '\\n');
require('node:fs').renameSync(marker + '.tmp', marker);
if (process.env.HOOK_SIGNAL_RELEASE) {
  while (!await Bun.file(process.env.HOOK_SIGNAL_RELEASE).exists()) await Bun.sleep(5);
} else setInterval(() => {}, 1000);
`
