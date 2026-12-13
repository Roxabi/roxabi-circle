import type { SlackOutcome } from '../types'
import type { Attendance, Context, Timing } from './projection'
import type { HuddleCall, HuddleRead, HuddleSubject } from './types'
import { absent, agree, type ObjectValue, record, seconds, userId } from './values'

function roster(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > 1000 || !value.every(userId))
    return null
  const unique = new Set<string>(value)
  return unique.size === value.length ? [...unique].sort() : null
}

// An absent roster is distinct from a malformed or contradictory roster.
function fileAttendance(context: Context): Attendance | null | false {
  const { canvas, transcript, timing } = context
  const canvasRoster =
    canvas.huddle_participant_ids == null ? null : roster(canvas.huddle_participant_ids)
  const transcriptRoster =
    transcript.huddle_participant_ids == null ? null : roster(transcript.huddle_participant_ids)
  if (
    (canvas.huddle_participant_ids != null && !canvasRoster) ||
    (transcript.huddle_participant_ids != null && !transcriptRoster)
  )
    return false
  if (
    canvasRoster &&
    transcriptRoster &&
    (canvasRoster.length !== transcriptRoster.length ||
      canvasRoster.some((id, i) => id !== transcriptRoster[i]))
  )
    return false
  const participants = canvasRoster ?? transcriptRoster
  if (!participants) return null
  if (timing.canvasEnd == null && timing.transcriptEnd == null) return false
  return {
    participants,
    huddleStart: seconds(timing.canvasStart) ?? seconds(timing.transcriptStart) ?? timing.start,
  }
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

// A share's thread timestamp locates a root but cannot prove origin or attendance.
function shareRoot(canvas: ObjectValue, channel: string): string | null | false {
  const shares = record(canvas.shares)
  const roots = new Set<string>()
  for (const visibility of ['private', 'public']) {
    if (!collectRoots(record(shares?.[visibility])?.[channel], roots)) return false
  }
  if (roots.size > 1) return false
  return [...roots][0] ?? null
}

function roomTimes(room: ObjectValue, timing: Timing): number | null {
  const start = seconds(room.date_start)
  const end = seconds(room.date_end)
  if (!(start && end) || start > timing.start || end < timing.start) return null
  if (
    !(
      agree(timing.canvasStart, start) &&
      agree(timing.transcriptStart, start) &&
      agree(timing.canvasEnd, end) &&
      agree(timing.transcriptEnd, end)
    )
  )
    return null
  return start
}

function roomRoot(
  message: ObjectValue,
  room: ObjectValue,
  root: string | null,
  start: number,
): boolean {
  const ts = message.ts
  return (
    typeof ts === 'string' &&
    /^[0-9]+\.[0-9]+$/.test(ts) &&
    Math.abs(Number(ts) - start) <= 60 &&
    (root === null || ts === root) &&
    room.thread_root_ts === ts &&
    room.canvas_thread_ts === ts
  )
}

function roomAttendance(
  message: ObjectValue,
  room: ObjectValue,
  context: Context,
  subject: HuddleSubject,
  root: string | null,
): Attendance | null {
  if (
    message.team !== subject.teamId ||
    message.channel !== context.channel ||
    room.call_family !== 'huddle' ||
    room.has_ended !== true
  )
    return null
  if (
    !Array.isArray(room.channels) ||
    room.channels.length !== 1 ||
    room.channels[0] !== context.channel
  )
    return null
  const huddleStart = roomTimes(room, context.timing)
  if (!(huddleStart && roomRoot(message, room, root, huddleStart))) return null
  const participants = roster(room.participant_history)
  return participants ? { participants, huddleStart } : null
}

function historyAttendance(
  history: ObjectValue,
  context: Context,
  subject: HuddleSubject,
  input: HuddleRead,
  root: string | null,
): Attendance | null {
  const metadata = record(history.response_metadata)
  if (
    !Array.isArray(history.messages) ||
    history.messages.length > 100 ||
    history.has_more !== false ||
    (metadata?.next_cursor != null && metadata.next_cursor !== '')
  )
    return null
  let match: Attendance | null = null
  for (const raw of history.messages) {
    const message = record(raw)
    if (message?.subtype !== 'huddle_thread') continue
    const room = record(message.room)
    if (
      !(
        room &&
        Array.isArray(room.attached_file_ids) &&
        room.attached_file_ids.includes(input.canvasId)
      )
    )
      continue
    const attendance = roomAttendance(message, room, context, subject, root)
    if (!attendance || match) return null
    match = attendance
  }
  return match
}

export async function findAttendance(
  call: HuddleCall,
  context: Context,
  subject: HuddleSubject,
  input: HuddleRead,
): Promise<SlackOutcome<Attendance | null>> {
  const direct = fileAttendance(context)
  if (direct === false) return absent()
  if (direct) return { status: 'ok', value: direct }
  const root = shareRoot(context.canvas, context.channel)
  if (root === false) return absent()
  const anchor = root === null ? context.timing.start : Number(root)
  const radius = root === null ? 60 : 1
  // Inspect only huddle metadata; ordinary message text and blocks are ignored.
  const history = await call('conversations.history', {
    channel: context.channel,
    oldest: String(Math.max(0, anchor - radius)),
    latest: String(anchor + radius),
    limit: '100',
  })
  if (history.status !== 'ok') return history
  return { status: 'ok', value: historyAttendance(history.value, context, subject, input, root) }
}
