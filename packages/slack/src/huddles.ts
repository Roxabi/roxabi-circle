import { listHuddles, readHuddle } from './huddles/files'
import { personalOAuth } from './huddles/oauth'
import type { SlackHuddles, SlackHuddlesOptions } from './huddles/types'

export type {
  HuddleCandidate,
  HuddleDocument,
  HuddleGrant,
  HuddlePage,
  HuddleRead,
  HuddleSubject,
  HuddleWindow,
  SlackHuddles,
  SlackHuddlesOptions,
} from './huddles/types'

function assertHuddleOptions(options: SlackHuddlesOptions): void {
  const invalid = () => {
    throw new Error('@kit/slack: invalid huddles configuration')
  }
  if (!options || typeof options !== 'object') invalid()
  for (const value of [
    options.clientId,
    options.clientSecret,
    options.expectedAppId,
    options.redirectUri,
    options.deploymentId,
  ]) {
    if (typeof value !== 'string' || !value.trim() || value.length > 2048) invalid()
  }
  const url = URL.canParse(options.redirectUri) ? new URL(options.redirectUri) : null
  if (url?.protocol !== 'https:' || url.hash || url.username || url.password) invalid()
  if (
    typeof options.fetch !== 'function' ||
    typeof options.isActive !== 'function' ||
    !options.crypto?.subtle ||
    typeof options.crypto.getRandomValues !== 'function'
  )
    invalid()
  const keys = [options.keyring?.current, options.keyring?.previous].filter(
    (key) => key !== undefined,
  )
  if (!options.keyring?.current || new Set(keys.map((entry) => entry.id)).size !== keys.length)
    invalid()
  if (keys.some((entry) => !validKey(entry))) invalid()
}

function validKey(entry: SlackHuddlesOptions['keyring']['current']): boolean {
  const key = entry.key
  return (
    /^[A-Za-z0-9._-]{1,64}$/.test(entry.id) &&
    key?.type === 'secret' &&
    !key.extractable &&
    key.algorithm.name === 'AES-GCM' &&
    'length' in key.algorithm &&
    key.algorithm.length === 256 &&
    key.usages.includes('encrypt') &&
    key.usages.includes('decrypt')
  )
}

/** A separate, stateless personal authorization; the App owns state and consent. */
export function createSlackHuddles(options: SlackHuddlesOptions): SlackHuddles {
  assertHuddleOptions(options)
  const oauth = personalOAuth(options)
  return {
    authorize: oauth.authorize,
    connect: oauth.connect,
    revoke: oauth.revoke,
    list: (grant, window) =>
      oauth.call(grant, (call, subject) => listHuddles(call, subject, window)),
    read: (grant, read) => oauth.call(grant, (call, subject) => readHuddle(call, subject, read)),
  }
}
