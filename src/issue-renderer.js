export function renderIssueDescription({ source, demand, plan }) {
  return [
    '<!-- Source: Feishu Bitable -->',
    `<!-- app_token: ${source.appToken} -->`,
    `<!-- table_id: ${source.tableId} -->`,
    `<!-- record_id: ${source.recordId} -->`,
    '',
    '<!-- feishu-ai-plan:start -->',
    '## 需求背景',
    plan.background,
    '',
    '## 目标',
    plan.goal,
    '',
    '## 范围',
    renderList(plan.scope),
    '',
    '## 不在范围',
    renderList(plan.out_of_scope),
    '',
    '## 任务拆解',
    renderTasks(plan.tasks),
    '',
    '## 验收标准',
    renderList(plan.acceptance_criteria),
    '',
    '## 风险点',
    renderList(plan.risks),
    '',
    '## 待确认问题',
    renderList(plan.open_questions),
    '<!-- feishu-ai-plan:end -->',
    '',
    '## 来源',
    `- 优先级：${demand.priority}`,
    `- 期望完成时间：${demand.due_date ?? '未填写'}`
  ].join('\n');
}

export function renderFallbackDescription({ source, demand, reason }) {
  return [
    '<!-- Source: Feishu Bitable -->',
    `<!-- app_token: ${source.appToken} -->`,
    `<!-- table_id: ${source.tableId} -->`,
    `<!-- record_id: ${source.recordId} -->`,
    '',
    '<!-- feishu-ai-plan:start -->',
    '## 需求背景',
    demand.background,
    '',
    '## 需求描述',
    demand.description,
    '',
    '## AI 生成状态',
    `AI 计划生成失败，已使用基础模板。原因：${reason}`,
    '<!-- feishu-ai-plan:end -->'
  ].join('\n');
}

function renderList(items) {
  if (!items?.length) return '- 无';
  return items.map((item) => `- ${item}`).join('\n');
}

function renderTasks(tasks) {
  return tasks.map((task, index) => `${index + 1}. **${task.title}**（${task.role}）：${task.description}`).join('\n');
}
