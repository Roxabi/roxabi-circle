import { permanent } from '../failures'
import type { SlackOutcome } from '../types'
import { findAttendance } from './attendance'
import {
  contextFrom,
  conversationKind,
  documentFrom,
  validCanvas,
  validRead,
  validTranscript,
} from './projection'
import type {
  HuddleCall,
  HuddleDocument,
  HuddlePage,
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

export async function readHuddle(
  call: HuddleCall,
  subject: HuddleSubject,
  input: HuddleRead,
): Promise<SlackOutcome<HuddleDocument | null>> {
  if (!validRead(input)) return permanent('payload_invalid')
  const canvasResult = await call('files.info', { file: input.canvasId })
  if (canvasResult.status !== 'ok') return canvasResult
  const canvas = record(canvasResult.value.file)
  if (!validCanvas(canvas, input, subject)) return absent()
  const transcriptResult = await call('files.info', {
    file: input.transcriptId,
    include_transcription: 'true',
  })
  if (transcriptResult.status !== 'ok') return transcriptResult
  const transcript = record(transcriptResult.value.file)
  if (!validTranscript(transcript, input, subject)) return absent()
  const context = contextFrom(canvas, transcript)
  if (!context) return absent()
  const conversation = await call('conversations.info', { channel: context.channel })
  if (conversation.status !== 'ok') return conversation
  const kind = conversationKind(record(conversation.value.channel), context, subject, input)
  if (!kind) return absent()
  const attendance = await findAttendance(call, context, subject, input)
  if (attendance.status !== 'ok') return attendance
  return { status: 'ok', value: documentFrom(context, attendance.value, kind, subject, input) }
}
