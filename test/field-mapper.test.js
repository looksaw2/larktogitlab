import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { computeContentHash, mapFeishuRecordToDemand } from '../src/field-mapper.js';

describe('mapFeishuRecordToDemand', () => {
  it('maps a Feishu record into demand input and GitLab metadata', () => {
    const record = {
      appToken: 'base_xxx',
      tableId: 'tbl_xxx',
      recordId: 'rec_xxx',
      fields: {
        '需求标题': '  导出任务支持失败重试  ',
        '需求背景': '当前导出任务失败后需要人工重新发起',
        '需求描述': '希望系统自动重试失败任务，并展示重试结果',
        '用户价值': '降低人工操作成本',
        '需求类型': '功能',
        '优先级': 'P1',
        '所属项目': '数据平台',
        '模块': '导出',
        '负责人邮箱': 'dev@example.com',
        '期望完成时间': '2026-07-15',
        '同步状态': '待同步'
      }
    };

    const result = mapFeishuRecordToDemand(record, {
      projects: { '数据平台': { gitlabProjectId: 123, gitlabProjectPath: 'group/data-platform' } },
      labels: {
        '需求类型:功能': 'type::feature',
        '优先级:P1': 'priority::P1',
        '模块:导出': 'module::export'
      },
      users: { 'dev@example.com': { gitlabUserId: 42, gitlabUsername: 'dev' } }
    });

    assert.deepEqual(result.demand, {
      title: '导出任务支持失败重试',
      background: '当前导出任务失败后需要人工重新发起',
      description: '希望系统自动重试失败任务，并展示重试结果',
      user_value: '降低人工操作成本',
      type: 'feature',
      priority: 'P1',
      module: 'export',
      due_date: '2026-07-15'
    });
    assert.equal(result.gitlab.projectId, 123);
    assert.deepEqual(result.gitlab.labels.sort(), ['module::export', 'priority::P1', 'source::feishu', 'type::feature']);
    assert.deepEqual(result.gitlab.assigneeIds, [42]);
    assert.equal(result.syncStatus, '待同步');
  });

  it('keeps owner email out of the AI input and falls back when assignee is unmapped', () => {
    const result = mapFeishuRecordToDemand({
      appToken: 'base_xxx',
      tableId: 'tbl_xxx',
      recordId: 'rec_xxx',
      fields: {
        '需求标题': '登录失败提示优化',
        '需求背景': '当前失败提示不清楚',
        '需求描述': '希望提示能区分密码错误和账号锁定',
        '需求类型': '功能',
        '优先级': 'P2',
        '所属项目': '运营后台',
        '负责人邮箱': 'unknown@example.com',
        '同步状态': '待同步'
      }
    }, {
      projects: { '运营后台': { gitlabProjectId: 234, gitlabProjectPath: 'group/ops-admin' } },
      labels: {
        '需求类型:功能': 'type::feature',
        '优先级:P2': 'priority::P2'
      },
      users: {}
    });

    assert.equal(Object.hasOwn(result.demand, 'owner_email'), false);
    assert.deepEqual(result.gitlab.assigneeIds, []);
    assert.ok(result.gitlab.labels.includes('assignee::unmapped'));
  });

  it('throws a validation error when a required field is missing', () => {
    assert.throws(() => mapFeishuRecordToDemand({
      appToken: 'base_xxx',
      tableId: 'tbl_xxx',
      recordId: 'rec_xxx',
      fields: {
        '需求标题': '缺少描述',
        '需求背景': '背景存在',
        '需求类型': '功能',
        '优先级': 'P1',
        '所属项目': '数据平台',
        '同步状态': '待同步'
      }
    }, {
      projects: { '数据平台': { gitlabProjectId: 123, gitlabProjectPath: 'group/data-platform' } },
      labels: {},
      users: {}
    }), /缺少必填字段: 需求描述/);
  });
});

describe('computeContentHash', () => {
  it('is stable for equivalent demand input regardless of object key order', () => {
    const left = computeContentHash({ title: 'A', priority: 'P1', scope: ['x', 'y'] });
    const right = computeContentHash({ scope: ['x', 'y'], priority: 'P1', title: 'A' });
    assert.equal(left, right);
  });
});
