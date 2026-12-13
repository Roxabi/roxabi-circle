import * as auditRepo from '@kit/auth/repos/audit'
import { kitNotificationDeliveries, kitNotifications } from '@kit/notifications/schema'
import { kitTaskAssignees, kitTasks } from '@kit/tasks/schema'
import { eq, sql } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createNotificationFixture, type NotificationFixture } from './fixture.test-support'

describe('atomic task creation', () => {
  let f: NotificationFixture
  beforeEach(async () => {
    f = await createNotificationFixture()
  })
  afterEach(() => {
    vi.restoreAllMocks()
    f.env.close()
  })

  async function create(visibility = 'shared') {
    return f.app.request(
      '/api/tasks',
      {
        method: 'POST',
        headers: await f.headersFor('user_staff', 'org_acme'),
        body: JSON.stringify({
          title: 'private-task-title',
          boardKey: 'main',
          visibility,
          assigneeIds: ['user_team_owner'],
        }),
      },
      f.env,
    )
  }
  async function tasks() {
    return f.db.select().from(kitTasks).where(eq(kitTasks.title, 'private-task-title'))
  }
  it('rolls back failed admission and creates exactly one task on retry', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    await f.db.run(
      sql.raw(
        "CREATE TRIGGER fail_task_notice BEFORE INSERT ON kit_notifications BEGIN SELECT RAISE(ABORT, 'secret-admission-error'); END",
      ),
    )
    const response = await create()
    expect(response.status).toBe(500)
    expect(await response.text()).not.toContain('secret-admission-error')
    expect(JSON.stringify(log.mock.calls)).toContain('task_notification_failed')
    expect(JSON.stringify(log.mock.calls)).not.toContain('secret-admission-error')
    expect(await tasks()).toEqual([])
    await f.db.run(sql.raw('DROP TRIGGER fail_task_notice'))
    const retried = await create()
    expect(retried.status).toBe(201)
    const rows = await tasks()
    expect(rows).toHaveLength(1)
    const assignees = await f.db
      .select()
      .from(kitTaskAssignees)
      .where(eq(kitTaskAssignees.taskId, rows[0]!.id))
    expect(assignees.map((item) => item.userId)).toEqual(['user_team_owner'])
    const notices = await f.db
      .select()
      .from(kitNotifications)
      .where(eq(kitNotifications.sourceId, rows[0]!.id))
    expect(notices).toHaveLength(1)
    const deliveries = await f.db
      .select()
      .from(kitNotificationDeliveries)
      .where(eq(kitNotificationDeliveries.notificationId, notices[0]!.id))
    expect(deliveries.length).toBeGreaterThan(0)
    for (const delivery of deliveries) {
      expect(delivery.admissionStatus).toBe('admitted')
      expect((await f.env.NOTIFICATION_DELIVERY.get(delivery.workflowId!)).id).toBe(
        delivery.workflowId,
      )
    }
  })
  it('keeps task creation successful when audit persistence fails', async () => {
    vi.spyOn(auditRepo, 'insertAuditEvent').mockRejectedValue(new Error('audit-private-detail'))
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect((await create()).status).toBe(201)
    expect(await tasks()).toHaveLength(1)
    expect(JSON.stringify(log.mock.calls)).toContain('audit_append_failed')
    expect(JSON.stringify(log.mock.calls)).not.toContain('audit-private-detail')
  })

  it('rolls back when a recipient loses source access before admission', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await f.db.run(
      sql.raw(
        "CREATE TRIGGER revoke_task_recipient BEFORE INSERT ON kit_tasks BEGIN UPDATE member SET role = 'reader' WHERE organization_id = 'org_acme' AND user_id = 'user_team_owner'; END",
      ),
    )
    expect((await create('internal')).status).toBe(500)
    expect(await tasks()).toEqual([])
    expect(
      await f.db
        .select()
        .from(kitNotifications)
        .where(eq(kitNotifications.userId, 'user_team_owner')),
    ).toEqual([])
  })
})
