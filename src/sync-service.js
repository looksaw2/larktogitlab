import { computeContentHash, mapFeishuRecordToDemand } from './field-mapper.js';
import { renderFallbackDescription, renderIssueDescription } from './issue-renderer.js';

export class SyncService {
  constructor({ repository, feishuClient, gitlabClient, aiClient, mappings }) {
    this.repository = repository;
    this.feishuClient = feishuClient;
    this.gitlabClient = gitlabClient;
    this.aiClient = aiClient;
    this.mappings = mappings;
  }

  async syncRecord(recordRef) {
    const rawRecord = await this.feishuClient.getRecord(recordRef);
    const mapped = mapFeishuRecordToDemand(rawRecord, this.mappings);
    const contentHash = computeContentHash(mapped.demand);
    const existing = await this.repository.getRecordSync(recordRef);

    if (existing?.lastContentHash === contentHash) {
      await this.feishuClient.writeBack(recordRef, {
        '同步状态': '已同步',
        '最后同步结果': '内容未变化，跳过 GitLab 更新',
        '内容指纹': contentHash
      });
      return { action: 'skipped', reason: 'content_unchanged' };
    }

    const { plan, aiFallbackReason } = await this.generatePlan(mapped);
    const description = aiFallbackReason
      ? renderFallbackDescription({ source: mapped.source, demand: mapped.demand, reason: aiFallbackReason })
      : renderIssueDescription({ source: mapped.source, demand: mapped.demand, plan });

    const issueInput = {
      title: plan?.issue_title ?? buildFallbackTitle(mapped),
      description,
      labels: aiFallbackReason ? [...mapped.gitlab.labels, 'ai::fallback'] : [...mapped.gitlab.labels, 'ai::generated'],
      assignee_ids: mapped.gitlab.assigneeIds,
      due_date: mapped.gitlab.dueDate
    };

    const issueIid = existing?.gitlabIssueIid ?? toNumber(mapped.existingIssueIid);
    const issue = issueIid
      ? await this.gitlabClient.updateIssue(mapped.gitlab.projectId, issueIid, issueInput)
      : await this.gitlabClient.createIssue(mapped.gitlab.projectId, issueInput);

    await this.repository.saveRecordSync({
      appToken: recordRef.appToken,
      tableId: recordRef.tableId,
      recordId: recordRef.recordId,
      gitlabProjectId: mapped.gitlab.projectId,
      gitlabIssueIid: issue.iid,
      gitlabIssueUrl: issue.web_url,
      lastContentHash: contentHash,
      lastSyncStatus: 'synced'
    });

    await this.feishuClient.writeBack(recordRef, {
      'GitLab Issue IID': String(issue.iid),
      'GitLab Issue 链接': issue.web_url,
      '同步状态': '已同步',
      '最后同步时间': new Date().toISOString(),
      '最后同步结果': issueIid ? '已更新 GitLab Issue' : '已创建 GitLab Issue',
      '内容指纹': contentHash
    });

    await this.repository.insertRunLog({
      eventId: recordRef.eventId,
      appToken: recordRef.appToken,
      tableId: recordRef.tableId,
      recordId: recordRef.recordId,
      action: issueIid ? 'updated' : 'created',
      status: 'success',
      contentHash
    });

    return { action: issueIid ? 'updated' : 'created', issue };
  }

  async generatePlan(mapped) {
    try {
      return { plan: await this.aiClient.generate(mapped.demand) };
    } catch (error) {
      return { plan: null, aiFallbackReason: error.message };
    }
  }
}

function buildFallbackTitle(mapped) {
  return `[${mapped.demand.priority}][${mapped.demand.type}] ${mapped.demand.title}`;
}

function toNumber(value) {
  if (!value) return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}
