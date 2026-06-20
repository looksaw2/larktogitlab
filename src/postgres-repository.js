export class PostgresRepository {
  constructor(db) {
    this.db = db;
  }

  async insertEvent(event) {
    const rows = await this.db.query(`
      insert into sync_event(event_id, event_type, app_token, table_id, record_id, raw_payload)
      values ($1, $2, $3, $4, $5, $6::jsonb)
      on conflict (event_id) do nothing
      returning id
    `, [event.eventId, event.eventType, event.appToken, event.tableId, event.recordId, JSON.stringify(event.rawPayload ?? {})]);
    return { inserted: rows.length > 0 };
  }

  async insertTask(task) {
    const rows = await this.db.query(`
      insert into sync_task(event_id, app_token, table_id, record_id)
      values ($1, $2, $3, $4)
      on conflict do nothing
      returning id
    `, [task.eventId, task.appToken, task.tableId, task.recordId]);
    return rows[0]?.[0] ? { id: Number(rows[0][0]) } : null;
  }

  async pickPendingTasks({ limit = 10, workerId = 'worker' } = {}) {
    const rows = await this.db.query(`
      with picked as (
        select id
        from sync_task
        where status = 'pending' and next_run_at <= now()
        order by id
        limit $1
        for update skip locked
      )
      update sync_task
      set status = 'processing', locked_at = now(), locked_by = $2, updated_at = now()
      where id in (select id from picked)
      returning id, event_id, app_token, table_id, record_id
    `, [limit, workerId]);
    return rows.map(([id, eventId, appToken, tableId, recordId]) => ({
      id: Number(id),
      eventId,
      appToken,
      tableId,
      recordId
    }));
  }

  async markTaskSuccess(taskId) {
    await this.db.query(`update sync_task set status = 'success', updated_at = now() where id = $1`, [taskId]);
  }

  async markTaskFailed(taskId, error) {
    await this.db.query(`
      update sync_task
      set status = case when retry_count >= 2 then 'failed' else 'pending' end,
          retry_count = retry_count + 1,
          next_run_at = now() + interval '30 seconds',
          error_message = $2,
          updated_at = now()
      where id = $1
    `, [taskId, error.message ?? String(error)]);
  }

  async getRecordSync(recordRef) {
    const rows = await this.db.query(`
      select gitlab_project_id, gitlab_issue_iid, gitlab_issue_url, last_content_hash
      from feishu_record_sync
      where app_token = $1 and table_id = $2 and record_id = $3
    `, [recordRef.appToken, recordRef.tableId, recordRef.recordId]);
    if (!rows.length) return undefined;
    const [gitlabProjectId, gitlabIssueIid, gitlabIssueUrl, lastContentHash] = rows[0];
    return {
      gitlabProjectId: Number(gitlabProjectId),
      gitlabIssueIid: Number(gitlabIssueIid),
      gitlabIssueUrl,
      lastContentHash
    };
  }

  async saveRecordSync(sync) {
    await this.db.query(`
      insert into feishu_record_sync(
        app_token, table_id, record_id, gitlab_project_id, gitlab_issue_iid,
        gitlab_issue_url, last_content_hash, last_sync_status, last_synced_at, updated_at
      )
      values ($1, $2, $3, $4, $5, $6, $7, $8, now(), now())
      on conflict (app_token, table_id, record_id)
      do update set
        gitlab_project_id = excluded.gitlab_project_id,
        gitlab_issue_iid = excluded.gitlab_issue_iid,
        gitlab_issue_url = excluded.gitlab_issue_url,
        last_content_hash = excluded.last_content_hash,
        last_sync_status = excluded.last_sync_status,
        last_synced_at = now(),
        updated_at = now()
    `, [
      sync.appToken,
      sync.tableId,
      sync.recordId,
      sync.gitlabProjectId,
      sync.gitlabIssueIid,
      sync.gitlabIssueUrl,
      sync.lastContentHash,
      sync.lastSyncStatus
    ]);
  }

  async insertRunLog(log) {
    await this.db.query(`
      insert into sync_run_log(
        event_id, app_token, table_id, record_id, gitlab_project_id,
        gitlab_issue_iid, action, status, content_hash, error_message
      )
      values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
    `, [
      log.eventId,
      log.appToken,
      log.tableId,
      log.recordId,
      log.gitlabProjectId ?? null,
      log.gitlabIssueIid ?? null,
      log.action,
      log.status,
      log.contentHash ?? null,
      log.errorMessage ?? null
    ]);
  }
}
