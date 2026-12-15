import { type DeliveryRef, deliveryRefSchema } from '@kit/notifications'
import {
  listDeliveryAdmissionCandidates,
  loadPendingAdmissionStates,
  type RecordDeliveryAdmissionObservationInput,
  recordDeliveryAdmissionObservation,
  recordDeliveryAdmissionObservations,
} from '@kit/notifications/repos'
import type { Env } from '../env'
import type { KitDb } from '../lib/db-type'
import { deliveryWorkflowId } from '../services/notifications/delivery-identity'
import type { NotificationRuntimePorts } from '../services/notifications/service'
import { createAdmissionHelpers } from './admission-helpers'

const present: Record<string, true> = {
  queued: true,
  running: true,
  waiting: true,
  paused: true,
  waitingForPause: true,
  rollingBack: true,
  complete: true,
  errored: true,
  terminated: true,
}

type Observation = { status: string; output?: unknown }

// Bound the number of simultaneous native creates as well as the size of each D1 batch.
const handoffSize = 10
type PendingState = {
  channel: string
  workflowId: string
  admissionStatus: string
  admissionDeadlineAt: number
}

function supported(ref: DeliveryRef, channel: string) {
  return channel === 'slack' || (ref.kind === 'user' && channel === 'email')
}

async function persistProofs(
  db: KitDb,
  proofs: RecordDeliveryAdmissionObservationInput[],
  interrupted: DeliveryRef[],
) {
  if (!proofs.length) return
  try {
    await recordDeliveryAdmissionObservations(db, proofs)
  } catch {
    // A single rejected receipt rolls back the batch. Isolate the writes, never repeat create().
    if (proofs.length === 1) {
      interrupted.push(proofs[0]!.ref)
      return
    }
    for (const proof of proofs) {
      try {
        await recordDeliveryAdmissionObservation(db, proof)
      } catch {
        interrupted.push(proof.ref)
      }
    }
  }
}

function incident(ref: DeliveryRef, code: string): void {
  console.error(
    JSON.stringify({ level: 'error', msg: code, orgId: ref.orgId, kind: ref.kind, id: ref.id }),
  )
}

export function createNotificationDeliveryRuntime(
  db: KitDb,
  env: Pick<Env, 'NOTIFICATION_DELIVERY'>,
  now: () => number = Date.now,
): NotificationRuntimePorts & {
  reconcileDeliveryAdmissions(input: { orgId: string; now: number; limit: number }): Promise<void>
} {
  async function observe(workflowId: string): Promise<Observation | null> {
    try {
      const instance = await env.NOTIFICATION_DELIVERY.get(workflowId)
      const status = await instance.status()
      return Object.hasOwn(present, status.status) ? status : null
    } catch {
      return null
    }
  }

  async function mark(
    ref: DeliveryRef,
    workflowId: string,
    kind: 'unknown' | 'expired' | 'admitted',
    proof: 'created' | 'instance_present' = 'instance_present',
  ) {
    return recordDeliveryAdmissionObservation(db, {
      ref,
      workflowId,
      observedAt: now(),
      observation: kind === 'admitted' ? { kind, proof } : { kind },
    })
  }

  const { project, createIfEligible } = createAdmissionHelpers(
    db,
    env,
    now,
    mark,
    observe,
    incident,
  )

  async function canObserve(ref: DeliveryRef, row: PendingState) {
    const { workflowId, admissionDeadlineAt } = row
    if (workflowId !== (await deliveryWorkflowId(ref))) {
      incident(ref, 'delivery_identity_mismatch')
      return false
    }
    if (row.admissionStatus === 'expired') return false
    if (!supported(ref, row.channel)) {
      await mark(ref, workflowId, now() >= admissionDeadlineAt ? 'expired' : 'unknown')
      incident(ref, 'delivery_channel_not_enabled')
      return false
    }
    if (now() < admissionDeadlineAt) return true
    if (row.admissionStatus !== 'admitted') await mark(ref, workflowId, 'expired')
    return false
  }

  async function observePending(
    refs: DeliveryRef[],
    pending: ReadonlyMap<string, PendingState>,
    interrupted: DeliveryRef[],
  ) {
    const candidates: DeliveryRef[] = []
    for (const ref of refs) {
      const row = pending.get(ref.id)
      if (!row) continue
      try {
        if (!(await canObserve(ref, row))) continue
        const status = await observe(row.workflowId)
        if (status) await project(ref, row.workflowId, status)
        else candidates.push(ref)
      } catch {
        interrupted.push(ref)
      }
    }
    return candidates
  }

  async function readPending(refs: DeliveryRef[], interrupted: DeliveryRef[]) {
    const { orgId, kind } = refs[0]!
    try {
      return await loadPendingAdmissionStates(db, { orgId, kind, ids: refs.map((ref) => ref.id) })
    } catch {
      interrupted.push(...refs)
      return null
    }
  }

  async function admitPage(refs: DeliveryRef[], interrupted: DeliveryRef[]) {
    const pending = await readPending(refs, interrupted)
    if (!pending) return
    const candidates = await observePending(refs, pending, interrupted)
    if (!candidates.length) return

    // A slow lookup may have raced a resolution or another observer. Re-read all candidates
    // together, then check the server clock immediately before each native create.
    const current = await readPending(candidates, interrupted)
    if (!current) return
    const proofs: RecordDeliveryAdmissionObservationInput[] = []
    await Promise.all(
      candidates.map(async (ref) => {
        const row = current.get(ref.id)
        if (!row || row.admissionStatus === 'expired') return
        if (row.workflowId !== pending.get(ref.id)!.workflowId || !supported(ref, row.channel)) {
          interrupted.push(ref)
          return
        }
        try {
          const proof = await createIfEligible(ref, row.workflowId, row)
          if (proof) proofs.push(proof)
        } catch {
          interrupted.push(ref)
        }
      }),
    )
    await persistProofs(db, proofs, interrupted)
  }

  async function admitDeliveries(refs: readonly DeliveryRef[]) {
    const interrupted: DeliveryRef[] = []
    const page: DeliveryRef[] = []
    for (const input of refs) {
      const parsed = deliveryRefSchema.safeParse(input)
      if (!parsed.success) {
        interrupted.push(input)
        continue
      }
      const { orgId, kind } = parsed.data
      const first = page[0]
      if (first && (page.length === handoffSize || orgId !== first.orgId || kind !== first.kind)) {
        await admitPage(page, interrupted)
        page.length = 0
      }
      page.push(parsed.data)
    }
    if (page.length) await admitPage(page, interrupted)
    return interrupted
  }

  return {
    admitDeliveries,
    reportFailure({ ref, code }) {
      incident(ref, code)
    },
    async reconcileDeliveryAdmissions(input) {
      const page = await listDeliveryAdmissionCandidates(
        db,
        { orgId: input.orgId },
        { now: input.now, limit: input.limit },
      )
      for (const candidate of page.items) {
        const interrupted = await admitDeliveries([candidate.ref])
        if (interrupted.length) incident(candidate.ref, 'delivery_admission_interrupted')
      }
    },
  }
}
