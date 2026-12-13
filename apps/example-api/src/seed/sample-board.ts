import * as tasksRepo from '@kit/tasks/repos'
import type { DrizzleD1Database } from 'drizzle-orm/d1'
import type { schema } from '../db/schema'
import { ensureDefaultBoard } from '../services/tasks'

const samples = [
  {
    id: 'task_sample_plan',
    title: 'Plan the next milestone',
    description: 'Agree on priorities for the coming weeks.',
  },
  {
    id: 'task_sample_review',
    title: 'Review team progress',
    description: 'Gather updates and unblock ongoing work.',
  },
  {
    id: 'task_sample_welcome',
    title: 'Welcome the team',
    description: 'Share the workspace with everyone.',
  },
] as const

export async function seedSampleBoard(db: DrizzleD1Database<typeof schema>, now: number) {
  const orgId = 'org_acme'
  await ensureDefaultBoard(db, orgId)
  const stages = await tasksRepo.listStages(db, orgId, 'main')
  for (const [index, sample] of samples.entries()) {
    if (await tasksRepo.getTask(db, orgId, sample.id)) continue
    const stage = stages[index % stages.length]!
    await tasksRepo.insertTask(db, {
      ...sample,
      orgId,
      boardKey: 'main',
      stageId: stage.id,
      visibility: 'shared',
      done: stage.isTerminal,
      createdBy: 'user_staff',
      createdAt: now,
      updatedAt: now,
    })
  }
}
