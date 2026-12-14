import { channelId, type ObjectValue, record } from './values'

export function candidateChannels(canvas: ObjectValue, transcript: ObjectValue): string[] | null {
  const rawData = transcript.huddle_transcription
  const data = record(rawData)
  if (rawData != null && !data) return null
  if (data?.channel_id != null) return channelId(data.channel_id) ? [data.channel_id] : null
  const shares = record(canvas.shares)
  return shares ? sharedChannels(shares) : null
}

// Without an explicit channel, every share must be resolvable. A time window around
// transcription start can find a room but cannot rule out a competing, earlier room.
function hasRoots(entries: unknown) {
  return (
    Array.isArray(entries) &&
    entries.length > 0 &&
    entries.length <= 100 &&
    entries.every((item) => typeof record(item)?.thread_ts === 'string')
  )
}

function sharedChannels(shares: ObjectValue): string[] | null {
  const channels = new Set<string>()
  for (const visibility of ['private', 'public']) {
    const value = shares[visibility]
    if (value == null) continue
    const group = record(value)
    if (!group) return null
    for (const channel of Object.keys(group)) {
      if (!(channelId(channel) && hasRoots(group[channel]))) return null
      channels.add(channel)
    }
  }
  return channels.size <= 3 ? [...channels] : null
}

function collectRoots(entries: unknown, roots: Set<string>): boolean {
  if (entries == null) return true
  if (!Array.isArray(entries) || entries.length > 100) return false
  for (const entry of entries) {
    const timestamp = record(entry)?.thread_ts
    if (timestamp == null) continue
    if (
      typeof timestamp !== 'string' ||
      !/^[0-9]+\.[0-9]+$/.test(timestamp) ||
      !Number.isFinite(Number(timestamp))
    )
      return false
    roots.add(timestamp)
  }
  return true
}

// Share timestamps locate roots but cannot prove origin or attendance.
export function shareRoots(canvas: ObjectValue, channel: string): string[] | false {
  const shares = record(canvas.shares)
  const roots = new Set<string>()
  for (const visibility of ['private', 'public']) {
    if (!collectRoots(record(shares?.[visibility])?.[channel], roots)) return false
  }
  if (roots.size > 3) return false
  return [...roots]
}
