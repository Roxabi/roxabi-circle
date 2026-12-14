import { permanent } from '../failures'
import type { SlackOutcome } from '../types'
import { candidateChannels, evidenceMatches, findAttendance } from './attendance'
import {
  type Attendance,
  type Context,
  contextFrom,
  conversationKind,
  documentFrom,
  proofFrom,
  validCanvas,
  validRead,
  validTranscript,
} from './projection'
import type {
  HuddleCall,
  HuddleDocument,
  HuddlePage,
  HuddleProof,
  HuddleRead,
  HuddleSubject,
  HuddleWindow,
} from './types'
import { absent, fileId, type ObjectValue, record, seconds } from './values'

const MAX_WINDOW = 31 * 24 * 60 * 60 * 1000
const PAGE_SIZE = 100

function validWindow(window: HuddleWindow): boolean {
  return (
    Number.isSafeInteger(window.oldest) &&
    Number.isSafeInteger(window.latest) &&
    window.oldest >= 0 &&
    window.latest > window.oldest &&
    window.latest - window.oldest <= MAX_WINDOW &&
    Number.isSafeInteger(window.page) &&
    window.page >= 1 &&
    window.page <= 1000
  )
}

function candidatesFrom(files: unknown[], window: HuddleWindow): HuddlePage['candidates'] | null {
  const candidates: HuddlePage['candidates'][number][] = []
  for (const raw of files) {
    const file = record(raw)
    if (file?.is_huddle_canvas !== true) continue
    const created = seconds(file.created)
    if (
      !(fileId(file.id) && created) ||
      (file.huddle_transcript_file_id != null && !fileId(file.huddle_transcript_file_id))
    )
      return null
    if (created * 1000 >= window.oldest && created * 1000 < window.latest)
      candidates.push({
        canvasId: file.id,
        transcriptId: file.huddle_transcript_file_id ?? null,
        createdAt: created * 1000,
      })
  }
  return candidates
}

function projectPage(value: ObjectValue, window: HuddleWindow): SlackOutcome<HuddlePage> {
  const paging = record(value.paging)
  const files = value.files
  if (
    !Array.isArray(files) ||
    files.length > PAGE_SIZE ||
    !paging ||
    paging.page !== window.page ||
    typeof paging.pages !== 'number' ||
    !Number.isSafeInteger(paging.pages) ||
    paging.pages < 0 ||
    paging.pages > 1000 ||
    (paging.pages !== 0 && paging.pages < window.page)
  )
    return permanent('invalid_response')
  const candidates = candidatesFrom(files, window)
  if (!candidates) return permanent('invalid_response')
  return {
    status: 'ok',
    value: { candidates, nextPage: window.page < paging.pages ? window.page + 1 : null },
  }
}

export async function listHuddles(
  call: HuddleCall,
  subject: HuddleSubject,
  window: HuddleWindow,
): Promise<SlackOutcome<HuddlePage>> {
  if (!validWindow(window)) return permanent('payload_invalid')
  const response = await call('files.list', {
    team_id: subject.teamId,
    ts_from: String(Math.floor(window.oldest / 1000)),
    ts_to: String(Math.floor((window.latest - 1) / 1000)),
    count: String(PAGE_SIZE),
    page: String(window.page),
  })
  return response.status === 'ok' ? projectPage(response.value, window) : response
}

type Inspection = { proof: HuddleProof; context: Context; attendance: Attendance }

async function inspect(
  call: HuddleCall,
  subject: HuddleSubject,
  input: HuddleRead,
): Promise<SlackOutcome<Inspection | null>> {
  if (!validRead(input)) return permanent('payload_invalid')
  const canvasResult = await call('files.info', { file: input.canvasId })
  if (canvasResult.status !== 'ok') return canvasResult
  const canvas = record(canvasResult.value.file)
  if (!validCanvas(canvas, input, subject)) return absent()
  const transcriptResult = await call('files.info', { file: input.transcriptId })
  if (transcriptResult.status !== 'ok') return transcriptResult
  const transcript = record(transcriptResult.value.file)
  if (!validTranscript(transcript, input, subject)) return absent()
  const channels = candidateChannels(canvas, transcript)
  if (!channels) return absent()
  return inspectChannels(call, subject, input, canvas, transcript, channels)
}

async function inspectChannels(
  call: HuddleCall,
  subject: HuddleSubject,
  input: HuddleRead,
  canvas: ObjectValue,
  transcript: ObjectValue,
  channels: string[],
): Promise<SlackOutcome<Inspection | null>> {
  let match: Inspection | null = null
  for (const channel of channels) {
    const context = contextFrom(canvas, transcript, channel)
    if (!context) return absent()
    const conversation = await call('conversations.info', { channel })
    if (conversation.status !== 'ok') return conversation
    const kind = conversationKind(record(conversation.value.channel), context, subject, input)
    if (!kind) continue
    const attendance = await findAttendance(call, context, subject, input)
    if (attendance.status !== 'ok') return attendance
    const proof = proofFrom(context, attendance.value, kind, subject, input)
    if (!(proof && attendance.value)) continue
    if (match) return absent()
    match = { proof, context, attendance: attendance.value }
  }
  return { status: 'ok', value: match }
}

export async function inspectHuddle(
  call: HuddleCall,
  subject: HuddleSubject,
  input: HuddleRead,
): Promise<SlackOutcome<HuddleProof | null>> {
  const result = await inspect(call, subject, input)
  return result.status === 'ok' ? { status: 'ok', value: result.value?.proof ?? null } : result
}

async function approved(proof: HuddleProof, approve: (proof: HuddleProof) => Promise<boolean>) {
  try {
    return typeof approve === 'function' && (await approve(proof)) === true
  } catch {
    return false
  }
}

export async function readHuddle(
  call: HuddleCall,
  subject: HuddleSubject,
  input: HuddleRead,
  approve: (proof: HuddleProof) => Promise<boolean>,
): Promise<SlackOutcome<HuddleDocument | null>> {
  const result = await inspect(call, subject, input)
  if (result.status !== 'ok') return result
  if (!result.value) return absent()
  const { proof, context, attendance } = result.value
  Object.freeze(proof.participantIds)
  if (!(await approved(Object.freeze(proof), approve))) return absent()
  const response = await call('files.info', {
    file: proof.transcriptId,
    include_transcription: 'true',
  })
  if (response.status !== 'ok') return response
  const transcript = record(response.value.file)
  if (!validTranscript(transcript, input, subject)) return absent()
  return completeDocument(context, proof, attendance, transcript)
}

function completeDocument(
  context: Context,
  proof: HuddleProof,
  attendance: Attendance,
  transcript: ObjectValue,
): SlackOutcome<HuddleDocument | null> {
  const data = record(transcript.huddle_transcription)
  const previous = record(context.transcript.huddle_transcription)
  if (
    data?.channel_id !== proof.channelId ||
    !seconds(data.date_start) ||
    (previous?.date_start != null && previous.date_start !== data.date_start) ||
    (previous?.date_end != null && previous.date_end !== data.date_end)
  )
    return absent()
  const complete = contextFrom(context.canvas, transcript, proof.channelId, true)
  if (!(complete && evidenceMatches(complete, attendance))) return absent()
  for (const field of [
    'team_id',
    'huddle_date_start',
    'huddle_date_end',
    'huddle_participant_ids',
  ]) {
    const before = context.transcript[field]
    const after = transcript[field]
    if (before != null && JSON.stringify(before) !== JSON.stringify(after)) return absent()
  }
  return { status: 'ok', value: documentFrom(complete, proof) }
}
