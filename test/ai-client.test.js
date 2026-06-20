import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { OpenAIDeliveryPlanClient } from '../src/openai-delivery-plan-client.js';

describe('OpenAIDeliveryPlanClient', () => {
  it('calls Responses API with gpt-5.5 and structured output schema', async () => {
    let capturedRequest;
    const client = new OpenAIDeliveryPlanClient({
      apiKey: 'test-key',
      fetch: async (url, init) => {
        capturedRequest = { url, init, body: JSON.parse(init.body) };
        return new Response(JSON.stringify({
          output_text: JSON.stringify({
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
          })
        }), { status: 200 });
      }
    });

    const plan = await client.generate({
      title: '导出任务支持失败重试',
      background: '背景',
      description: '描述',
      type: 'feature',
      priority: 'P1'
    });

    assert.equal(capturedRequest.url, 'https://api.openai.com/v1/responses');
    assert.equal(capturedRequest.init.headers.Authorization, 'Bearer test-key');
    assert.equal(capturedRequest.body.model, 'gpt-5.5');
    assert.equal(capturedRequest.body.text.format.type, 'json_schema');
    assert.equal(capturedRequest.body.text.format.strict, true);
    assert.equal(capturedRequest.body.tools, undefined);
    assert.equal(plan.issue_title, '[P1][feature] 导出任务支持失败重试');
  });
});
