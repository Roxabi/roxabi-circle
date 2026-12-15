import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import { identity } from './identity'

const here = dirname(fileURLToPath(import.meta.url))
const boot = readFileSync(join(here, '../../public/theme-boot.js'), 'utf8')

it.each([
  ['dark', true],
  ['light', false],
] as const)(
  'boots the stored %s theme from the identity key before React mounts',
  (theme, dark) => {
    localStorage.setItem(identity.storageKeys.theme, theme)
    document.documentElement.classList.toggle('dark', !dark)
    new Function(boot)()
    expect(document.documentElement.classList.contains('dark')).toBe(dark)
  },
)
