import { describe, expect, it, vi } from 'vitest'
import { listHuddles, readHuddle } from '../huddles/files'
import type { HuddleCall, HuddleSubject } from '../huddles/types'

const subject: HuddleSubject = {
  orgId: 'org',
  installationId: 'install',
  generation: 1,
  teamId: 'T123',
  userId: 'user',
  slackUserId: 'U1',
  membershipId: 'member',
  consentId: 'consent',
}
const input = { canvasId: 'F1', transcriptId: 'F2', approvedChannelIds: ['C1'] }
const start = 1700000000
const none = { status: 'ok', value: null }

type Fixture = {
  canvas: Record<string, unknown>
  transcript: Record<string, unknown>
  conversation: Record<string, unknown>
  history: Record<string, unknown>
}
function fixture(kind: 'im' | 'mpim' | 'channel' = 'im'): Fixture {
  const channel = kind === 'im' ? 'D1' : kind === 'mpim' ? 'G1' : 'C1'
  return {
    canvas: {
      id: 'F1',
      is_huddle_canvas: true,
      huddle_transcript_file_id: 'F2',
      title: 'Meeting\u0000title',
    } as Record<string, unknown>,
    transcript: {
      id: 'F2',
      filetype: 'huddle_transcript',
      huddle_transcription: {
        channel_id: channel,
        date_start: start,
        lines: [
          { user_id: 'U1', contents: 'hello\u0000world' },
          { user_id: 'U2', contents: 'hi' },
        ],
      },
    } as Record<string, unknown>,
    conversation: {
      id: channel,
      context_team_id: 'T123',
      is_im: kind === 'im',
      is_mpim: kind === 'mpim',
      is_channel: kind === 'channel',
    } as Record<string, unknown>,
    history: {
      has_more: false,
      messages: [
        {
          subtype: 'huddle_thread',
          team: 'T123',
          channel,
          ts: '1700000000.123456',
          text: 'not huddle content',
          room: {
            call_family: 'huddle',
            has_ended: true,
            date_start: start,
            date_end: start + 300,
            channels: [channel],
            attached_file_ids: ['F1'],
            thread_root_ts: '1700000000.123456',
            canvas_thread_ts: '1700000000.123456',
            participant_history: ['U2', 'U1'],
            participants: [],
            pending_invitees: { U3: {} },
          },
        },
      ],
    } as Record<string, unknown>,
  }
}
function provider(f: Fixture) {
  return vi.fn<HuddleCall>(async (method, form) => {
    if (method === 'files.info')
      return { status: 'ok', value: { file: form.file === 'F1' ? f.canvas : f.transcript } }
    if (method === 'conversations.info') return { status: 'ok', value: { channel: f.conversation } }
    if (method === 'conversations.history') return { status: 'ok', value: f.history }
    throw new Error('unexpected request')
  })
}
function room(f: Fixture): Record<string, unknown> {
  return ((f.history.messages as Record<string, unknown>[])[0]?.room ?? {}) as Record<
    string,
    unknown
  >
}
function data(f: Fixture): Record<string, unknown> {
  return f.transcript.huddle_transcription as Record<string, unknown>
}

describe('huddle discovery', () => {
  it('returns only canvas references in the half-open window with bounded pagination', async () => {
    const call = vi.fn<HuddleCall>(async () => ({
      status: 'ok',
      value: {
        files: [
          {
            id: 'F1',
            is_huddle_canvas: true,
            created: start,
            huddle_transcript_file_id: 'F2',
            title: 'private',
          },
          { id: 'F3', is_huddle_canvas: true, created: start + 1 },
          { id: 'F4', created: start, title: 'ordinary' },
        ],
        paging: { page: 1, pages: 2 },
      },
    }))
    expect(
      await listHuddles(call, subject, {
        oldest: start * 1000,
        latest: (start + 1) * 1000,
        page: 1,
      }),
    ).toEqual({
      status: 'ok',
      value: {
        candidates: [{ canvasId: 'F1', transcriptId: 'F2', createdAt: start * 1000 }],
        nextPage: 2,
      },
    })
    expect(call).toHaveBeenCalledWith(
      'files.list',
      expect.objectContaining({ team_id: 'T123', count: '100', page: '1' }),
    )
  })
  it('rejects unbounded requests and malformed paging without leaking provider data', async () => {
    const call = vi.fn<HuddleCall>(async () => ({
      status: 'ok',
      value: { files: [], paging: { page: 2, pages: 1 }, secret: 'private' },
    }))
    expect(await listHuddles(call, subject, { oldest: 0, latest: 32 * 86400000, page: 1 })).toEqual(
      { status: 'permanent', code: 'payload_invalid' },
    )
    expect(call).not.toHaveBeenCalled()
    expect(await listHuddles(call, subject, { oldest: 0, latest: 1000, page: 1 })).toEqual({
      status: 'permanent',
      code: 'invalid_response',
    })
  })
})

describe('huddle read', () => {
  it.each(['im', 'mpim', 'channel'] as const)(
    'uses the linked completed huddle roster for %s',
    async (kind) => {
      const f = fixture(kind)
      const call = provider(f)
      const result = await readHuddle(call, subject, input)
      expect(result).toEqual({
        status: 'ok',
        value: {
          canvasId: 'F1',
          transcriptId: 'F2',
          channelId: f.conversation.id,
          conversation: kind,
          startedAt: start * 1000,
          title: 'Meetingtitle',
          participantIds: ['U1', 'U2'],
          lines: [
            { userId: 'U1', text: 'helloworld' },
            { userId: 'U2', text: 'hi' },
          ],
        },
      })
      expect(call).toHaveBeenCalledTimes(4)
      expect(call).toHaveBeenLastCalledWith('conversations.history', {
        channel: f.conversation.id,
        oldest: String(start - 60),
        latest: String(start + 60),
        limit: '100',
      })
    },
  )
  it('locates an earlier root from the original conversation share, then proves the completed room', async () => {
    const f = fixture()
    data(f).date_start = start + 120
    f.canvas.shares = {
      private: {
        D1: [{ thread_ts: '1700000000.123456' }],
        D2: [{ thread_ts: '1699990000.000000' }],
      },
    }
    const call = provider(f)
    expect(await readHuddle(call, subject, input)).toMatchObject({
      status: 'ok',
      value: { startedAt: start * 1000, participantIds: ['U1', 'U2'] },
    })
    expect(call).toHaveBeenLastCalledWith('conversations.history', {
      channel: 'D1',
      oldest: '1699999999.123456',
      latest: '1700000001.123456',
      limit: '100',
    })
    room(f).attached_file_ids = ['F9']
    expect(await readHuddle(provider(f), subject, input)).toEqual(none)
  })
  it('accepts a documented direct-message response without team fields after proving attendance', async () => {
    const f = fixture()
    delete f.conversation.context_team_id
    const call = provider(f)
    expect(await readHuddle(call, subject, input)).toMatchObject({
      status: 'ok',
      value: { conversation: 'im', participantIds: ['U1', 'U2'] },
    })
    expect(call).toHaveBeenCalledWith(
      'conversations.history',
      expect.objectContaining({ channel: 'D1' }),
    )
    room(f).participant_history = ['U2']
    expect(await readHuddle(provider(f), subject, input)).toEqual(none)
  })
  it.each(['mpim', 'channel'] as const)(
    'requires workspace proof for %s conversations',
    async (kind) => {
      const f = fixture(kind)
      delete f.conversation.context_team_id
      expect(await readHuddle(provider(f), subject, input)).toEqual(none)
    },
  )
  it('checks two share roots and accepts exactly one linked completed huddle', async () => {
    const f = fixture()
    f.canvas.shares = {
      private: { D1: [{ thread_ts: '1700000000.123456' }, { thread_ts: '1700000100.123456' }] },
    }
    const base = provider(f)
    const call = vi.fn<HuddleCall>(async (method, form) => {
      if (method === 'conversations.history' && form.oldest === '1700000099.123456')
        return {
          status: 'ok',
          value: {
            messages: [
              {
                subtype: 'huddle_thread',
                ts: '1700000100.123456',
                room: { attached_file_ids: ['F9'] },
              },
            ],
            has_more: false,
          },
        }
      return base(method, form)
    })
    expect(await readHuddle(call, subject, input)).toMatchObject({
      status: 'ok',
      value: { participantIds: ['U1', 'U2'] },
    })
    expect(call.mock.calls.filter(([method]) => method === 'conversations.history')).toHaveLength(2)
  })
  it('refuses distinct linked completed huddles and incomplete or failing later history', async () => {
    const f = fixture()
    data(f).date_start = start + 120
    f.canvas.shares = {
      private: { D1: [{ thread_ts: '1700000000.123456' }, { thread_ts: '1700000100.123456' }] },
    }
    const first = (f.history.messages as Record<string, unknown>[])[0]
    const second = {
      ...first,
      ts: '1700000100.123456',
      room: {
        ...room(f),
        date_start: start + 100,
        thread_root_ts: '1700000100.123456',
        canvas_thread_ts: '1700000100.123456',
      },
    }
    const base = provider(f)
    const call = vi.fn<HuddleCall>(async (method, form) => {
      if (method === 'conversations.history' && form.oldest === '1700000099.123456')
        return { status: 'ok', value: { messages: [second], has_more: false } }
      return base(method, form)
    })
    expect(await readHuddle(call, subject, input)).toEqual(none)
    call.mockImplementation(async (method, form) => {
      if (method === 'conversations.history' && form.oldest === '1700000099.123456')
        return { status: 'ok', value: { messages: [], has_more: true } }
      return base(method, form)
    })
    expect(await readHuddle(call, subject, input)).toEqual(none)
    call.mockImplementation(async (method, form) => {
      if (method === 'conversations.history' && form.oldest === '1700000099.123456')
        return {
          status: 'ok',
          value: {
            messages: [{ subtype: 'huddle_thread', ts: '1700000100.123456', room: {} }],
            has_more: false,
          },
        }
      return base(method, form)
    })
    expect(await readHuddle(call, subject, input)).toEqual(none)
    call.mockImplementation(async (method, form) => {
      if (method === 'conversations.history' && form.oldest === '1700000099.123456')
        return { status: 'retryable', code: 'rate_limited' }
      return base(method, form)
    })
    expect(await readHuddle(call, subject, input)).toEqual({
      status: 'retryable',
      code: 'rate_limited',
    })
  })
  it('refuses more than three distinct share roots before reading history', async () => {
    const f = fixture()
    f.canvas.shares = {
      private: {
        D1: ['1700000000.1', '1700000001.1', '1700000002.1', '1700000003.1'].map((thread_ts) => ({
          thread_ts,
        })),
      },
    }
    const call = provider(f)
    expect(await readHuddle(call, subject, input)).toEqual(none)
    expect(call).toHaveBeenCalledTimes(3)
  })
  it('uses a complete file roster only for a completed huddle', async () => {
    const f = fixture()
    f.canvas.huddle_participant_ids = ['U2', 'U1']
    f.canvas.huddle_date_end = start + 300
    const call = provider(f)
    expect(await readHuddle(call, subject, input)).toMatchObject({
      status: 'ok',
      value: { participantIds: ['U1', 'U2'] },
    })
    expect(call).toHaveBeenCalledTimes(3)
    delete f.canvas.huddle_date_end
    expect(await readHuddle(call, subject, input)).toEqual(none)
  })
  it.each([
    [
      'wrong transcript',
      (f: Fixture) => {
        f.canvas.huddle_transcript_file_id = 'F3'
      },
    ],
    [
      'wrong canvas workspace',
      (f: Fixture) => {
        f.canvas.team_id = 'T999'
      },
    ],
    [
      'conflicting conversation type',
      (f: Fixture) => {
        f.conversation.is_channel = true
      },
    ],
    [
      'conflicting end times',
      (f: Fixture) => {
        f.canvas.huddle_date_end = start + 300
        f.transcript.huddle_date_end = start + 301
      },
    ],
    [
      'wrong workspace',
      (f: Fixture) => {
        f.conversation.context_team_id = 'T999'
      },
    ],
    [
      'conflicting direct-message team',
      (f: Fixture) => {
        delete f.conversation.context_team_id
        f.conversation.team_id = 'T999'
      },
    ],
    [
      'conflicting direct-message teams',
      (f: Fixture) => {
        f.conversation.team_id = 'T999'
      },
    ],
    [
      'reshared channel',
      (f: Fixture) => {
        data(f).channel_id = 'C2'
        f.conversation.id = 'C2'
        f.conversation.is_im = false
        f.conversation.is_channel = true
      },
    ],
    [
      'incomplete history',
      (f: Fixture) => {
        f.history.has_more = true
      },
    ],
    [
      'missing cursor completion',
      (f: Fixture) => {
        f.history.response_metadata = { next_cursor: 'more' }
      },
    ],
    [
      'unlinked canvas',
      (f: Fixture) => {
        room(f).attached_file_ids = ['F9']
      },
    ],
    [
      'duplicate matched roots',
      (f: Fixture) => {
        const messages = f.history.messages as unknown[]
        messages.push(messages[0])
      },
    ],
    [
      'wrong root',
      (f: Fixture) => {
        room(f).thread_root_ts = '1700000001.1'
      },
    ],
    [
      'ongoing huddle',
      (f: Fixture) => {
        room(f).has_ended = false
      },
    ],
    [
      'wrong origin',
      (f: Fixture) => {
        room(f).channels = ['C1']
      },
    ],
    [
      'missing presence',
      (f: Fixture) => {
        delete room(f).participant_history
      },
    ],
    [
      'invited but not attending',
      (f: Fixture) => {
        room(f).participant_history = ['U2']
      },
    ],
    [
      'speaker outside roster',
      (f: Fixture) => {
        room(f).participant_history = ['U1']
      },
    ],
    [
      'duplicate participant IDs',
      (f: Fixture) => {
        room(f).participant_history = ['U1', 'U1', 'U2']
      },
    ],
    [
      'oversized transcription',
      (f: Fixture) => {
        data(f).lines = [{ user_id: 'U1', contents: 'x'.repeat(1_000_001) }]
      },
    ],
    [
      'conflicting file rosters',
      (f: Fixture) => {
        f.canvas.huddle_participant_ids = ['U1']
        f.transcript.huddle_participant_ids = ['U1', 'U2']
      },
    ],
    [
      'incomplete transcription',
      (f: Fixture) => {
        delete data(f).lines
      },
    ],
  ])('refuses %s', async (_label, mutate) => {
    const f = fixture()
    mutate(f)
    expect(await readHuddle(provider(f), subject, input)).toEqual(none)
  })
  it('rejects invalid identifiers before contacting the provider', async () => {
    const call = provider(fixture())
    expect(await readHuddle(call, subject, { ...input, canvasId: 'F1/escape' })).toEqual({
      status: 'permanent',
      code: 'payload_invalid',
    })
    expect(call).not.toHaveBeenCalled()
  })
  it('permits an unidentified line but never substitutes it for presence', async () => {
    const f = fixture()
    data(f).lines = [{ user_id: null, contents: 'unidentified' }]
    expect(await readHuddle(provider(f), subject, input)).toMatchObject({
      status: 'ok',
      value: { participantIds: ['U1', 'U2'], lines: [{ userId: null, text: 'unidentified' }] },
    })
    delete room(f).participant_history
    expect(await readHuddle(provider(f), subject, input)).toEqual(none)
  })
  it('does not use speakers or current room members as a presence roster', async () => {
    const f = fixture()
    delete room(f).participant_history
    room(f).participants = ['U1', 'U2']
    expect(await readHuddle(provider(f), subject, input)).toEqual(none)
  })
  it('never includes provider payload in failures and stops at failed requests', async () => {
    const f = fixture()
    const call = provider(f)
    call.mockResolvedValueOnce({ status: 'retryable', code: 'provider_unavailable' })
    expect(await readHuddle(call, subject, input)).toEqual({
      status: 'retryable',
      code: 'provider_unavailable',
    })
    expect(call).toHaveBeenCalledTimes(1)
  })
})
