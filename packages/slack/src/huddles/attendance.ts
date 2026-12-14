import type { SlackOutcome } from '../types'
import type { Attendance, Context, Timing } from './projection'
import { shareRoots } from './shares'
import type { HuddleCall, HuddleRead, HuddleSubject } from './types'
import { agree, fileId, type ObjectValue, record, seconds, userId } from './values'

// Only a complete lookup with no linked room (null) can be skipped in favour of another share.
const unresolved = { status: 'ok', value: false } as const
type Search = SlackOutcome<Attendance | null | false>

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
  const huddleStart = seconds(timing.canvasStart) ?? seconds(timing.transcriptStart)
  const huddleEnd = seconds(timing.canvasEnd) ?? seconds(timing.transcriptEnd)
  if (!(huddleStart && huddleEnd)) return null
  return { participants, huddleStart, huddleEnd }
}

export function evidenceMatches(context: Context, attendance: Attendance): boolean {
  const direct = fileAttendance(context)
  if (direct === false) return false
  const { timing } = context
  if (
    !(
      agree(timing.canvasStart, attendance.huddleStart) &&
      agree(timing.transcriptStart, attendance.huddleStart) &&
      agree(timing.canvasEnd, attendance.huddleEnd) &&
      agree(timing.transcriptEnd, attendance.huddleEnd)
    ) ||
    (timing.start !== null &&
      (timing.start < attendance.huddleStart || timing.start > attendance.huddleEnd))
  )
    return false
  const data = record(context.transcript.huddle_transcription)
  if (data?.date_end != null && data.date_end !== attendance.huddleEnd) return false
  const rosterValues = [
    context.canvas.huddle_participant_ids,
    context.transcript.huddle_participant_ids,
  ]
  return rosterValues.every((value) => {
    if (value == null) return true
    const participants = roster(value)
    return (
      !!participants &&
      participants.length === attendance.participants.length &&
      participants.every((id, i) => id === attendance.participants[i])
    )
  })
}

function roomTimes(room: ObjectValue, timing: Timing): number | null {
  const start = seconds(room.date_start)
  const end = seconds(room.date_end)
  if (
    !(start && end) ||
    start > end ||
    (timing.start !== null && (start > timing.start || end < timing.start))
  )
    return null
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
  return participants ? { participants, huddleStart, huddleEnd: room.date_end as number } : null
}

function completeHistory(history: ObjectValue): unknown[] | null {
  const metadata = record(history.response_metadata)
  if (
    !Array.isArray(history.messages) ||
    history.messages.length > 100 ||
    history.has_more !== false ||
    (metadata?.next_cursor != null && metadata.next_cursor !== '')
  )
    return null
  return history.messages
}

function ordinaryShare(message: ObjectValue, context: Context) {
  return (
    record(context.transcript.huddle_transcription)?.channel_id === context.channel &&
    message.type === 'message' &&
    (message.subtype == null || message.subtype === 'file_share') &&
    message.room == null
  )
}

function rootMessage(messages: unknown[], root: string) {
  let message: ObjectValue | null = null
  for (const raw of messages) {
    const candidate = record(raw)
    if (candidate?.ts !== root) continue
    if (message || candidate.hidden || !agree(candidate.thread_ts, root)) return null
    message = candidate
  }
  return message
}

function exactAttendance(
  messages: unknown[],
  root: string,
  context: Context,
  subject: HuddleSubject,
  input: HuddleRead,
  provenTeam: unknown,
): Attendance | null | false {
  const message = rootMessage(messages, root)
  if (!(message && agree(message.channel, context.channel))) return false
  if ((message.team ?? provenTeam) !== subject.teamId) return false
  if (ordinaryShare(message, context)) return null
  if (
    message.subtype !== 'huddle_thread' ||
    message.team !== subject.teamId ||
    message.channel !== context.channel
  )
    return false
  const room = record(message.room)
  if (
    room?.thread_root_ts !== root ||
    !Array.isArray(room.attached_file_ids) ||
    !room.attached_file_ids.every(fileId)
  )
    return false
  if (!room.attached_file_ids.includes(input.canvasId)) return null
  return roomAttendance(message, room, context, subject, root) ?? false
}

function windowAttendance(
  messages: unknown[],
  context: Context,
  subject: HuddleSubject,
  input: HuddleRead,
): Attendance | null | false {
  let match: Attendance | null = null
  for (const raw of messages) {
    const message = record(raw)
    if (message?.subtype !== 'huddle_thread') continue
    const room = record(message.room)
    if (!(room && Array.isArray(room.attached_file_ids))) return false
    if (!room.attached_file_ids.includes(input.canvasId)) continue
    const attendance = roomAttendance(message, room, context, subject, null)
    if (!attendance || match) return false
    match = attendance
  }
  return match
}

function historyQuery(context: Context, root: string | null) {
  const anchor = root === null ? context.timing.start : Number(root)
  if (anchor === null) return null
  const radius = root === null ? 60 : 1
  return {
    channel: context.channel,
    oldest: String(Math.max(0, anchor - radius)),
    latest: String(anchor + radius),
    limit: '100',
  }
}

async function searchRoots(
  call: HuddleCall,
  context: Context,
  subject: HuddleSubject,
  input: HuddleRead,
  roots: readonly (string | null)[],
  provenTeam: unknown,
): Promise<Search> {
  let match: Attendance | null = null
  // Inspect only huddle metadata; ordinary message text and blocks are ignored.
  for (const root of roots) {
    const query = historyQuery(context, root)
    if (!query) return unresolved
    const history = await call('conversations.history', query)
    if (history.status !== 'ok') return history
    const messages = completeHistory(history.value)
    if (!messages) return unresolved
    const attendance =
      root === null
        ? windowAttendance(messages, context, subject, input)
        : exactAttendance(messages, root, context, subject, input, provenTeam)
    if (attendance === false || (attendance && match)) return unresolved
    if (attendance) match = attendance
  }
  return { status: 'ok', value: match }
}

export async function findAttendance(
  call: HuddleCall,
  context: Context,
  subject: HuddleSubject,
  input: HuddleRead,
  conversation: ObjectValue,
): Promise<Search> {
  const direct = fileAttendance(context)
  if (direct === false) return unresolved
  const team =
    conversation.context_team_id ??
    conversation.team_id ??
    context.transcript.team_id ??
    context.canvas.team_id
  if (
    direct &&
    team === subject.teamId &&
    record(context.transcript.huddle_transcription)?.channel_id === context.channel
  )
    return evidenceMatches(context, direct) ? { status: 'ok', value: direct } : unresolved
  const roots = shareRoots(context.canvas, context.channel)
  if (roots === false) return unresolved
  const result = await searchRoots(
    call,
    context,
    subject,
    input,
    roots.length ? roots : [null],
    team,
  )
  if (result.status !== 'ok' || !result.value) return result
  return evidenceMatches(context, result.value) ? result : unresolved
}
