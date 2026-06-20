import { ExternalApiError, ValidationError } from './errors.js';
import { deliveryPlanJsonSchema, validateDeliveryPlan } from './delivery-plan-schema.js';

export class OpenAIDeliveryPlanClient {
  constructor({
    apiKey = process.env.OPENAI_API_KEY,
    baseUrl = process.env.OPENAI_BASE_URL ?? 'https://api.openai.com/v1',
    model = process.env.OPENAI_MODEL ?? 'gpt-5.5',
    fetch: fetchImpl = globalThis.fetch
  } = {}) {
    this.apiKey = apiKey;
    this.baseUrl = baseUrl.replace(/\/$/, '');
    this.model = model;
    this.fetch = fetchImpl;
  }

  async generate(demandInput) {
    if (!this.apiKey) throw new ValidationError('缺少 OPENAI_API_KEY');

    const response = await this.fetch(`${this.baseUrl}/responses`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        model: this.model,
        input: [
          {
            role: 'system',
            content: [{ type: 'input_text', text: buildSystemPrompt() }]
          },
          {
            role: 'user',
            content: [{ type: 'input_text', text: JSON.stringify(demandInput, null, 2) }]
          }
        ],
        text: {
          format: {
            type: 'json_schema',
            name: 'delivery_plan',
            strict: true,
            schema: deliveryPlanJsonSchema
          }
        }
      })
    });

    const bodyText = await response.text();
    if (!response.ok) {
      throw new ExternalApiError(`OpenAI Responses API 调用失败: ${response.status}`, {
        status: response.status,
        body: bodyText
      });
    }

    const body = JSON.parse(bodyText);
    const plan = JSON.parse(extractOutputText(body));
    const validation = validateDeliveryPlan(plan);
    if (!validation.ok) throw new ValidationError(validation.message);
    return plan;
  }
}

function extractOutputText(body) {
  if (body.output_text) return body.output_text;
  const text = body.output
    ?.flatMap((item) => item.content ?? [])
    .find((content) => content.type === 'output_text')
    ?.text;
  if (!text) throw new ValidationError('OpenAI 响应中没有 output_text');
  return text;
}

function buildSystemPrompt() {
  return [
    '你是一个资深研发项目经理。',
    '请把输入的飞书需求记录整理为 GitLab Issue 交付计划。',
    '边界：',
    '1. 不判断需求是否应该做。',
    '2. 不编造输入中不存在的业务背景、系统现状或技术方案。',
    '3. 不修改 due_date、priority、type。',
    '4. 不输出 Markdown。',
    '5. 不调用工具。',
    '生成要求：',
    '1. background 复述并补齐需求背景，但不能新增事实。',
    '2. goal 写成工程团队可以执行的目标。',
    '3. scope 写本次要做的范围。',
    '4. out_of_scope 写本次明确不做的内容。',
    '5. tasks 拆成 2 到 8 个研发/测试/上线任务。',
    '6. acceptance_criteria 必须可测试、可验收。',
    '7. risks 写实现和上线风险。',
    '8. open_questions 写缺失信息。'
  ].join('\n');
}
