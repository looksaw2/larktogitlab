export const deliveryPlanJsonSchema = {
  type: 'object',
  additionalProperties: false,
  required: [
    'issue_title',
    'background',
    'goal',
    'scope',
    'out_of_scope',
    'tasks',
    'acceptance_criteria',
    'risks',
    'open_questions'
  ],
  properties: {
    issue_title: { type: 'string' },
    background: { type: 'string' },
    goal: { type: 'string' },
    scope: { type: 'array', items: { type: 'string' }, minItems: 1 },
    out_of_scope: { type: 'array', items: { type: 'string' } },
    tasks: {
      type: 'array',
      minItems: 2,
      maxItems: 8,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['title', 'description', 'role'],
        properties: {
          title: { type: 'string' },
          description: { type: 'string' },
          role: { type: 'string', enum: ['backend', 'frontend', 'qa', 'devops', 'product', 'unknown'] }
        }
      }
    },
    acceptance_criteria: { type: 'array', items: { type: 'string' }, minItems: 2 },
    risks: { type: 'array', items: { type: 'string' } },
    open_questions: { type: 'array', items: { type: 'string' } }
  }
};

export function validateDeliveryPlan(plan) {
  const missing = deliveryPlanJsonSchema.required.filter((key) => plan[key] === undefined);
  if (missing.length > 0) return { ok: false, message: `AI 输出缺少字段: ${missing.join(', ')}` };
  if (!Array.isArray(plan.tasks) || plan.tasks.length < 2 || plan.tasks.length > 8) {
    return { ok: false, message: 'AI 输出 tasks 数量必须在 2 到 8 之间' };
  }
  if (!Array.isArray(plan.acceptance_criteria) || plan.acceptance_criteria.length < 2) {
    return { ok: false, message: 'AI 输出 acceptance_criteria 至少需要 2 条' };
  }
  return { ok: true };
}
