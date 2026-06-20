import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { InMemoryRepository } from '../src/in-memory-repository.js';
import { SyncService } from '../src/sync-service.js';

function buildService({ existingSync } = {}) {
  const repository = new InMemoryRepository();
  if (existingSync) repository.recordSyncs.set(existingSync.key, existingSync.value);

  const feishu = {
    async getRecord() {
      return {
        appToken: 'base_xxx',
        tableId: 'tbl_xxx',
        recordId: 'rec_xxx',
        fields: {
          '需求标题': '导出任务支持失败重试',
          '需求背景': '当前导出任务失败后需要人工重新发起',
          '需求描述': '希望系统自动重试失败任务，并展示重试结果',
          '需求类型': '功能',
          '优先级': 'P1',
          '所属项目': '数据平台',
          '同步状态': '待同步'
        }
      };
    },
    async writeBack(recordRef, fields) {
      repository.writeBacks.push({ recordRef, fields });
    }
  };

  const ai = {
    async generate() {
      return {
        issue_title: '[P1][feature] 导出任务支持失败重试',
        background: '背景',
        goal: '目标',
        scope: ['范围'],
        out_of_scope: [],
        tasks: [
          { title: '后端任务', description: '实现后端逻辑', role: 'backend' },
          { title: '测试任务', description: '补充测试', role: 'qa' }
        ],
        acceptance_criteria: ['可以验收', '可以回归'],
        risks: [],
        open_questions: []
      };
    }
  };

  const gitlab = {
    created: [],
    updated: [],
    async createIssue(projectId, input) {
      this.created.push({ projectId, input });
      return { iid: 77, web_url: 'https://gitlab.example.com/group/project/-/issues/77' };
    },
    async updateIssue(projectId, issueIid, input) {
      this.updated.push({ projectId, issueIid, input });
      return { iid: issueIid, web_url: `https://gitlab.example.com/group/project/-/issues/${issueIid}` };
    }
  };

  const service = new SyncService({
    repository,
    feishuClient: feishu,
    gitlabClient: gitlab,
    aiClient: ai,
    mappings: {
      projects: { '数据平台': { gitlabProjectId: 123, gitlabProjectPath: 'group/data-platform' } },
      labels: {
        '需求类型:功能': 'type::feature',
        '优先级:P1': 'priority::P1'
      },
      users: {}
    }
  });

  return { service, repository, gitlab };
}

describe('SyncService', () => {
  it('creates a GitLab issue and writes the result back to Feishu', async () => {
    const { service, repository, gitlab } = buildService();

    const result = await service.syncRecord({
      eventId: 'evt_1',
      appToken: 'base_xxx',
      tableId: 'tbl_xxx',
      recordId: 'rec_xxx'
    });

    assert.equal(result.action, 'created');
    assert.equal(gitlab.created.length, 1);
    assert.equal(gitlab.created[0].projectId, 123);
    assert.ok(gitlab.created[0].input.description.includes('<!-- feishu-ai-plan:start -->'));
    assert.equal(repository.writeBacks[0].fields['GitLab Issue IID'], '77');
    assert.equal(repository.writeBacks[0].fields['同步状态'], '已同步');
  });

  it('updates an existing GitLab issue when record sync mapping exists', async () => {
    const key = 'base_xxx:tbl_xxx:rec_xxx';
    const { service, gitlab } = buildService({
      existingSync: {
        key,
        value: {
          appToken: 'base_xxx',
          tableId: 'tbl_xxx',
          recordId: 'rec_xxx',
          gitlabProjectId: 123,
          gitlabIssueIid: 88,
          lastContentHash: 'old'
        }
      }
    });

    const result = await service.syncRecord({
      eventId: 'evt_2',
      appToken: 'base_xxx',
      tableId: 'tbl_xxx',
      recordId: 'rec_xxx'
    });

    assert.equal(result.action, 'updated');
    assert.equal(gitlab.updated.length, 1);
    assert.equal(gitlab.updated[0].issueIid, 88);
  });
});
