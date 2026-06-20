import { createHash } from 'node:crypto';
import { ValidationError } from './errors.js';
import { stableJson } from './stable-json.js';

const REQUIRED_FIELDS = ['需求标题', '需求背景', '需求描述', '需求类型', '优先级', '所属项目', '同步状态'];

const TYPE_FALLBACK = {
  '功能': 'feature',
  '缺陷': 'bug',
  '优化': 'improvement',
  '任务': 'task',
  feature: 'feature',
  bug: 'bug',
  improvement: 'improvement',
  task: 'task'
};

const MODULE_FALLBACK = {
  '导出': 'export',
  '登录': 'login',
  '鉴权': 'auth'
};

export function mapFeishuRecordToDemand(record, mappings) {
  const fields = record.fields ?? {};
  const missing = REQUIRED_FIELDS.filter((field) => !readField(fields, field));
  if (missing.length > 0) {
    throw new ValidationError(`缺少必填字段: ${missing.join(', ')}`, { missing });
  }

  const projectKey = readField(fields, '所属项目');
  const project = mappings.projects?.[projectKey];
  if (!project) {
    throw new ValidationError(`项目映射不存在: ${projectKey}`, { projectKey });
  }

  const typeRaw = readField(fields, '需求类型');
  const priority = readField(fields, '优先级');
  const moduleRaw = readField(fields, '模块');
  const ownerEmail = readField(fields, '负责人邮箱');

  const type = normalizeValue(typeRaw, mappings.labels?.[`需求类型:${typeRaw}`], TYPE_FALLBACK);
  const module = moduleRaw ? normalizeValue(moduleRaw, mappings.labels?.[`模块:${moduleRaw}`], MODULE_FALLBACK) : undefined;

  const labels = ['source::feishu'];
  addMappedLabel(labels, mappings.labels, '需求类型', typeRaw);
  addMappedLabel(labels, mappings.labels, '优先级', priority);
  if (moduleRaw) addMappedLabel(labels, mappings.labels, '模块', moduleRaw);

  const assignee = ownerEmail ? mappings.users?.[ownerEmail] : undefined;
  const assigneeIds = assignee ? [assignee.gitlabUserId] : [];
  if (ownerEmail && !assignee) labels.push('assignee::unmapped');

  const demand = removeUndefined({
    title: readField(fields, '需求标题'),
    background: readField(fields, '需求背景'),
    description: readField(fields, '需求描述'),
    user_value: readField(fields, '用户价值') || undefined,
    type,
    priority,
    module,
    due_date: normalizeDate(readField(fields, '期望完成时间')) || undefined
  });

  return {
    source: {
      appToken: record.appToken,
      tableId: record.tableId,
      recordId: record.recordId
    },
    demand,
    gitlab: {
      projectId: project.gitlabProjectId,
      projectPath: project.gitlabProjectPath,
      labels: [...new Set(labels)],
      assigneeIds,
      dueDate: demand.due_date
    },
    existingIssueIid: readField(fields, 'GitLab Issue IID') || undefined,
    syncStatus: readField(fields, '同步状态')
  };
}

export function computeContentHash(value) {
  return createHash('sha256').update(stableJson(value)).digest('hex');
}

function readField(fields, name) {
  const value = fields[name];
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value.trim();
  return String(value).trim();
}

function addMappedLabel(labels, labelMappings, sourceField, sourceValue) {
  const label = labelMappings?.[`${sourceField}:${sourceValue}`];
  if (label) labels.push(label);
}

function normalizeValue(raw, mappedLabel, fallbackMap) {
  if (mappedLabel?.includes('::')) return mappedLabel.split('::').at(-1);
  return fallbackMap[raw] ?? raw;
}

function normalizeDate(value) {
  if (!value) return '';
  return value.slice(0, 10);
}

function removeUndefined(value) {
  return Object.fromEntries(Object.entries(value).filter(([, nested]) => nested !== undefined));
}
