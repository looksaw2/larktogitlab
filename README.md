# Lark To GitLab MVP

最小 MVP：飞书多维表格记录变更后，后端读取完整记录，使用 OpenAI `gpt-5.5` 生成结构化交付计划，再创建或更新 GitLab Issue，并把结果回写飞书。

## MVP 技术栈

| 模块 | 实现 |
| --- | --- |
| Runtime | Node.js ESM，零运行时依赖 |
| 数据库 | PostgreSQL |
| 任务处理 | PostgreSQL `sync_task` 任务表 |
| 飞书 | 飞书开放平台 OpenAPI |
| GitLab | GitLab REST API v4 |
| AI | OpenAI Responses API + `gpt-5.5` + Structured Outputs |

MVP 不使用 Kafka、RabbitMQ、Redis 队列、LangChain、MCP、Skill、Agent SDK。

## 文件结构

```text
src/
  server.js                    # HTTP Webhook 服务
  worker.js                    # 单次 worker 执行入口
  worker-runner.js             # 从 sync_task 拉取并处理任务
  sync-service.js              # 同步主编排
  field-mapper.js              # 飞书字段 -> DemandInput/GitLab metadata
  openai-delivery-plan-client.js
  feishu-client.js
  gitlab-client.js
  postgres-repository.js
db/schema.sql
mappings.example.json
```

## 初始化

```bash
cp .env.example .env
docker compose up -d postgres
```

如果数据库已经存在，需要手动执行：

```bash
psql "$DATABASE_URL" -f db/schema.sql
```

## 运行

```bash
npm test
npm start
```

Webhook:

```text
POST http://localhost:3000/webhooks/feishu
```

健康检查:

```text
GET http://localhost:3000/healthz
```

手动执行一次 worker:

```bash
npm run worker
```

## 字段映射

`mappings.example.json` 里维护三类映射：

| 映射 | 用途 |
| --- | --- |
| `projects` | 飞书“所属项目” -> GitLab project id |
| `labels` | 飞书枚举值 -> GitLab label |
| `users` | 负责人邮箱 -> GitLab user id |

传给 AI 的字段只有：

```json
{
  "title": "...",
  "background": "...",
  "description": "...",
  "user_value": "...",
  "type": "feature",
  "priority": "P1",
  "module": "export",
  "due_date": "2026-07-15"
}
```

负责人邮箱、项目 key、飞书 token、GitLab token、record id 不传给 AI。

## AI 边界

AI 只生成 `DeliveryPlanJson`，后端再渲染 Markdown 并调用 GitLab API。

AI 不直接读取飞书，不直接调用 GitLab，不使用 MCP，不使用 Skill，不使用 Tools。
