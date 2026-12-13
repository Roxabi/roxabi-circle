import type { SlackOutcome } from '../types'

export type ObjectValue = Readonly<Record<string, unknown>>

export const fileId = (value: unknown): value is string =>
  typeof value === 'string' && /^F[A-Z0-9]{1,63}$/.test(value)
export const userId = (value: unknown): value is string =>
  typeof value === 'string' && /^[UW][A-Z0-9]{1,63}$/.test(value)
export const channelId = (value: unknown): value is string =>
  typeof value === 'string' && /^[CDG][A-Z0-9]{1,63}$/.test(value)
export const record = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
export const seconds = (value: unknown): number | null =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : null
export const absent = (): SlackOutcome<null> => ({ status: 'ok', value: null })
export const agree = (left: unknown, right: unknown): boolean =>
  left == null || right == null || left === right
