# AI 需求到计划的交付演进：飞书多维表格到 GitLab Issue

## 1. 目标

当产品、业务或项目成员在飞书多维表格中新增或修改需求记录后，系统自动识别这次变更，将需求转换为标准交付计划，并在 GitLab 中创建或更新对应 Issue。

这套流程的核心不是简单搬运字段，而是把“表格里的需求描述”演进为“工程团队可以执行、跟踪、验收的 GitLab Issue”。

## 2. 总体演进图

```mermaid
flowchart LR
    A[飞书多维表格<br/>需求新增/修改] --> B{变更触发方式}
    B -->|优先| C[飞书开放平台事件订阅<br/>记录新增/更新/删除回调]
    B -->|补偿| D[定时扫描多维表格<br/>按更新时间/版本号检测变化]

    C --> E[Webhook 接收层<br/>验签、解密、challenge 校验]
    D --> E

    E --> F[事件标准化<br/>app_token/table_id/record_id/event_id]
    F --> G[幂等与去重<br/>event_id + record_id + version/hash]
    G --> H[读取完整记录<br/>调用飞书多维表格 API]
    H --> I[字段校验与映射<br/>需求字段 -> Issue 字段]
    I --> J[AI 需求理解<br/>补全背景、拆解任务、生成验收标准]
    J --> K[生成交付计划<br/>范围、任务、风险、排期、验收]
    K --> L{是否已有 GitLab Issue}
    L -->|无 issue_iid| M[创建 GitLab Issue]
    L -->|有 issue_iid| N[更新 GitLab Issue]
    M --> O[回写飞书<br/>issue 链接、状态、同步时间]
    N --> O
    O --> P[交付跟踪<br/>GitLab 状态/评论/负责人回流]
    P --> Q[持续优化<br/>优化需求模板和 AI 计划规则]
```

### 2.1 MVP 固定技术栈

这版先按最小 MVP 做，不做技术菜单，不引入 Kafka、RabbitMQ、LangChain、LlamaIndex、外部 MCP Server 或复杂 Agent 编排。

| 模块 | MVP 固定选择 | 说明 |
| --- | --- | --- |
| 后端服务 | Node.js 20 + TypeScript + NestJS | 一个 API 服务即可，负责飞书 Webhook、同步任务、GitLab 写入 |
| 数据库 | PostgreSQL | 保存事件、飞书记录和 GitLab Issue 的映射、内容 hash、同步日志 |
| 任务处理 | PostgreSQL 任务表 + 定时 worker | MVP 不上独立消息队列；Webhook 只写任务表，worker 轮询待处理任务 |
| 飞书集成 | 飞书开放平台 OpenAPI | 事件订阅、读取多维表格记录、回写 Issue 链接和同步状态 |
| GitLab 集成 | GitLab REST API v4 | 创建/更新 Issue，按 `project_id + issue_iid` 维护映射 |
| AI 模型 | OpenAI Responses API + `gpt-5.5` | 用于把需求记录生成结构化交付计划 |
| AI 输出 | Structured Outputs JSON Schema | AI 先输出 JSON，再由后端渲染 GitLab Markdown |
| 模板渲染 | Handlebars | 把 AI 生成的 JSON 渲染为 GitLab Issue 描述 |
| 配置 | `.env` + 数据库配置表 | 密钥走环境变量，字段映射和项目映射走数据库 |
| 部署 | Docker Compose | 只需要 `api` 和 `postgres` 两个服务，后续再拆 worker 和队列 |

### 2.2 MVP 不做什么

| 暂不做 | 原因 |
| --- | --- |
| Kafka / RabbitMQ | MVP 事件量不大，数据库任务表足够支撑幂等和重试 |
| LangChain / LlamaIndex | 当前只需要一次结构化生成，不需要复杂检索链和 Agent 编排 |
| 外部 MCP Server | 飞书和 GitLab 都由后端直接调用 API，不让模型直接操作外部系统 |
| OpenAI Skills | 本场景不是让模型执行 shell/文件处理任务，只需要模型生成结构化计划 |
| 多模型路由 | 先固定 `gpt-5.5`，避免不同模型输出风格导致计划不稳定 |
| 自动创建 GitLab label | MVP 先要求 label 预先存在，减少权限和异常分支 |
| GitLab 状态回流 | 第一版先打通飞书到 GitLab，回流放第二阶段 |

### 2.3 MVP 端到端步骤

| 步骤 | 输入 | 输出 | 技术实现 | 关键点 |
| --- | --- | --- | --- | --- |
| 1. 飞书记录变更 | 用户新增/修改多维表格记录 | 飞书事件 | 飞书事件订阅 | 事件只表示“记录变了”，不直接拿事件体生成 Issue |
| 2. Webhook 接收 | 飞书 POST 请求 | `sync_event` 记录 | NestJS Controller | 完成 challenge、验签、解密，快速返回 |
| 3. 写任务表 | `event_id`、`record_id` | `sync_task` 待处理任务 | PostgreSQL | `event_id` 唯一，重复事件不重复处理 |
| 4. Worker 取任务 | `sync_task` | 同步上下文 | NestJS Scheduler | 每 10 秒拉取 `pending` 任务，标记为 `processing` |
| 5. 读取飞书记录 | `app_token/table_id/record_id` | 完整字段 | Feishu OpenAPI | 必须读取最新完整记录 |
| 6. 字段映射 | 飞书字段 | `DemandInput` | TypeScript mapper | 字段名、字段 ID、枚举值都要有明确映射 |
| 7. 判断是否同步 | `DemandInput` | 跳过或继续 | 业务规则 | 只有状态为 `待同步` 或 `已同步后再次修改` 才处理 |
| 8. 计算 hash | `DemandInput` | `content_hash` | SHA-256 | hash 未变化则跳过 GitLab 更新 |
| 9. AI 生成计划 | `DemandInput` | `DeliveryPlanJson` | OpenAI Responses API + `gpt-5.5` + Structured Outputs | 只生成计划，不调用飞书/GitLab 工具 |
| 10. 渲染 Issue | `DeliveryPlanJson` | Markdown 描述 | Handlebars | 模板保留 `record_id` 隐藏注释 |
| 11. 查映射 | `record_id` | 创建或更新决策 | `feishu_record_sync` | 有 `issue_iid` 就更新，没有就创建 |
| 12. 写 GitLab | title/description/labels/due_date | Issue 结果 | GitLab REST API | 负责人映射失败时不阻塞创建 |
| 13. 保存结果 | Issue ID、URL、hash | 同步映射 | PostgreSQL | 保存 `gitlab_project_id`、`issue_iid`、`content_hash` |
| 14. 回写飞书 | Issue 链接、状态、时间 | 表格可见结果 | Feishu OpenAPI | 回写失败只标记任务失败，不删除 GitLab Issue |

## 3. 关键结论：飞书修改后怎么触发

飞书多维表格修改后，建议采用“两层触发机制”：

1. **主链路：事件订阅**
   - 在飞书开放平台创建企业自建应用。
   - 给应用开通多维表格相关权限。
   - 在事件订阅中配置后端 Webhook 地址。
   - 当多维表格记录发生新增、修改或删除时，飞书向 Webhook 推送事件。
   - 后端收到事件后，不直接相信事件里的简略字段，而是用事件中的 `app_token`、`table_id`、`record_id` 再查一次飞书多维表格 API，拿到最新完整记录。

2. **补偿链路：定时扫描**
   - 每 1 到 5 分钟扫描一次目标表格。
   - 根据“最近修改时间”“版本号”“内容 hash”判断哪些记录发生变化。
   - 用于兜底以下情况：
     - 飞书事件回调失败。
     - 应用事件订阅范围没有覆盖某些变更。
     - Webhook 服务短暂不可用。
     - 网络抖动导致事件丢失或重复。

所以，这不是“AI 定时猜测表格有没有变化”，而是：

```mermaid
flowchart TD
    A[用户修改飞书多维表格记录] --> B{是否收到飞书事件}
    B -->|收到| C[立即触发同步]
    B -->|未收到或失败| D[定时扫描发现记录已变更]
    D --> C
    C --> E[读取最新记录]
    E --> F[生成或更新 GitLab Issue]
```

## 4. 详细时序图

```mermaid
sequenceDiagram
    autonumber
    participant User as 用户
    participant Bitable as 飞书多维表格
    participant Event as 飞书开放平台事件
    participant Sync as 同步服务
    participant Task as PostgreSQL任务表
    participant AI as AI 计划生成
    participant GitLab as GitLab API
    participant DB as 映射数据库

    User->>Bitable: 新增或修改需求记录
    Bitable-->>Event: 产生记录变更事件
    Event-->>Sync: POST Webhook 回调
    Sync->>Sync: 校验签名/解密/challenge
    Sync->>Task: 写入同步任务 event_id + record_id
    Task-->>Sync: Worker 拉取待处理任务
    Sync->>DB: 检查 event_id/record_id 是否已处理
    alt 未处理
        Sync->>Bitable: 查询完整记录
        Bitable-->>Sync: 返回最新字段值
        Sync->>Sync: 字段校验、变更判断、内容 hash
        Sync->>AI: 生成 Issue 标题、描述、任务拆解、验收标准
        AI-->>Sync: 返回标准交付计划
        Sync->>DB: 查询 record_id 是否已绑定 issue_iid
        alt 未绑定 Issue
            Sync->>GitLab: 创建 Issue
            GitLab-->>Sync: 返回 issue_iid / web_url
            Sync->>DB: 保存 record_id 与 issue_iid 映射
            Sync->>Bitable: 回写 issue 链接、同步状态、同步时间
        else 已绑定 Issue
            Sync->>GitLab: 更新 Issue 标题/描述/标签/负责人
            GitLab-->>Sync: 返回更新结果
            Sync->>Bitable: 回写同步状态、同步时间
        end
    else 已处理
        Sync->>Sync: 忽略重复事件
    end
```

## 5. 需求记录如何变成 GitLab Issue

### 5.1 MVP 飞书字段

MVP 先固定一张需求表，字段不要太多。字段越稳定，AI 输出越稳定，后端映射也越容易排查。

| 飞书字段名 | 字段类型 | 必填 | 后端字段 | 用途 |
| --- | --- | --- | --- | --- |
| 需求标题 | 文本 | 是 | `title` | GitLab Issue 标题和 AI 输入 |
| 需求背景 | 多行文本 | 是 | `background` | AI 生成背景、目标和风险 |
| 需求描述 | 多行文本 | 是 | `description` | AI 任务拆解的主要输入 |
| 用户价值 | 多行文本 | 否 | `user_value` | 帮助 AI 判断目标和验收重点 |
| 需求类型 | 单选 | 是 | `type` | 映射 GitLab label |
| 优先级 | 单选 | 是 | `priority` | 映射 GitLab label |
| 所属项目 | 单选 | 是 | `project_key` | 映射 GitLab `project_id` |
| 模块 | 单选 | 否 | `module` | 映射 GitLab label |
| 负责人邮箱 | 文本 | 否 | `owner_email` | 映射 GitLab `assignee_id` |
| 期望完成时间 | 日期 | 否 | `due_date` | 映射 GitLab `due_date` |
| 同步状态 | 单选 | 是 | `sync_status` | 控制是否同步 |
| GitLab Issue IID | 文本 | 否 | `gitlab_issue_iid` | 回写后用于更新原 Issue |
| GitLab Issue 链接 | URL | 否 | `gitlab_issue_url` | 回写给需求方查看 |
| 最后同步时间 | 日期时间 | 否 | `last_synced_at` | 排查同步问题 |
| 最后同步结果 | 多行文本 | 否 | `last_sync_result` | 记录成功、失败、跳过原因 |
| 内容指纹 | 文本 | 否 | `content_hash` | 判断内容是否真的变更 |

### 5.2 字段映射规则

MVP 里映射分三类：直接映射、配置表映射、AI 输入映射。

#### 5.2.1 直接映射

| 飞书字段 | 后端字段 | GitLab 字段 | 规则 |
| --- | --- | --- | --- |
| 需求标题 | `title` | `title` | GitLab 标题格式：`[P1][feature] 导出任务支持失败重试` |
| 期望完成时间 | `due_date` | `due_date` | 转为 `YYYY-MM-DD` |
| GitLab Issue IID | `gitlab_issue_iid` | `iid` | 有值则更新，没有值则创建 |
| GitLab Issue 链接 | `gitlab_issue_url` | 无 | 只用于飞书展示 |

#### 5.2.2 配置表映射

项目、类型、优先级、模块、负责人不要写死在代码里，MVP 至少建 4 张配置表。

```sql
create table project_mapping (
    feishu_project_key varchar(128) primary key,
    gitlab_project_id bigint not null,
    gitlab_project_path text not null,
    enabled boolean not null default true
);
```

示例：

| 飞书所属项目 | `feishu_project_key` | GitLab Project |
| --- | --- | --- |
| 数据平台 | `data-platform` | `12345` |
| 运营后台 | `ops-admin` | `23456` |

```sql
create table label_mapping (
    source_field varchar(64) not null,
    source_value varchar(128) not null,
    gitlab_label varchar(128) not null,
    primary key (source_field, source_value)
);
```

示例：

| 飞书字段 | 飞书值 | GitLab label |
| --- | --- | --- |
| 需求类型 | 功能 | `type::feature` |
| 需求类型 | 缺陷 | `type::bug` |
| 优先级 | P0 | `priority::P0` |
| 优先级 | P1 | `priority::P1` |
| 模块 | 导出 | `module::export` |

```sql
create table user_mapping (
    feishu_owner_email varchar(256) primary key,
    gitlab_user_id bigint not null,
    gitlab_username varchar(128) not null,
    enabled boolean not null default true
);
```

负责人映射规则：

1. 飞书表格里 MVP 先使用“负责人邮箱”文本字段，不用复杂人员字段。
2. 后端用邮箱查 `user_mapping`。
3. 查到则设置 `assignee_ids=[gitlab_user_id]`。
4. 查不到则不设置 assignee，并添加 `assignee::unmapped` label。
5. 查不到负责人不阻塞 Issue 创建。

```sql
create table field_mapping (
    feishu_field_name varchar(128) primary key,
    internal_field_name varchar(128) not null,
    required boolean not null default false
);
```

`field_mapping` 用于把飞书字段名映射到后端字段名。后续如果飞书字段改名，只改配置，不改代码。

#### 5.2.3 AI 输入映射

只有这些字段会传给 AI：

| 后端字段 | 是否传给 AI | 说明 |
| --- | --- | --- |
| `title` | 是 | 用于生成 Issue 标题建议和目标 |
| `background` | 是 | 用于生成背景、风险 |
| `description` | 是 | 用于生成范围、任务拆解、验收标准 |
| `user_value` | 是 | 用于生成目标和验收重点 |
| `type` | 是 | 用于判断任务类型 |
| `priority` | 是 | 用于判断拆解粒度和风险 |
| `module` | 是 | 用于生成模块上下文 |
| `owner_email` | 否 | 不传给 AI，避免泄露个人信息 |
| `project_key` | 否 | 不传给 AI，只用于 GitLab 项目映射 |
| `due_date` | 是 | 用于判断排期风险，不让 AI 改日期 |
| `gitlab_issue_iid` | 否 | 只用于创建/更新判断 |

AI 只生成 GitLab Issue 描述中的交付计划，不决定 `project_id`、`assignee_id`、`labels`、`due_date`。

## 6. 单条需求的处理流程

```mermaid
flowchart TD
    A[收到 record_id] --> B[读取飞书完整记录]
    B --> C{记录是否满足同步条件}
    C -->|否| C1[记录为草稿/字段缺失/状态不需要同步<br/>写入跳过原因]
    C -->|是| D[计算内容 hash]
    D --> E{hash 是否变化}
    E -->|未变化| E1[忽略本次同步<br/>避免重复更新 GitLab]
    E -->|已变化| F[校验必填字段]
    F --> G{字段是否完整}
    G -->|否| G1[回写同步失败<br/>提示缺失字段]
    G -->|是| H[AI 生成交付计划]
    H --> I[渲染 GitLab Issue 模板]
    I --> J{是否已有 issue_iid}
    J -->|无| K[创建 Issue]
    J -->|有| L[更新 Issue]
    K --> M[保存映射关系]
    L --> M
    M --> N[回写飞书同步结果]
```

## 7. AI 生成方案

MVP 里 AI 只做一件事：把已经校验通过的飞书需求字段，转换成结构化的 GitLab Issue 交付计划。

AI 不负责：

1. 判断需求要不要做。
2. 读取飞书数据。
3. 创建或更新 GitLab Issue。
4. 决定 GitLab 项目、负责人、label。
5. 直接调用任何 MCP 工具或外部系统。

### 7.1 MVP 使用哪个 AI

| 项目 | MVP 选择 |
| --- | --- |
| AI 服务 | OpenAI API |
| API | Responses API |
| 模型 | `gpt-5.5` |
| 输出方式 | Structured Outputs，强制 JSON Schema |
| SDK | `openai` Node.js SDK |
| 是否使用 OpenAI Tools | 不使用 |
| 是否使用 MCP | 不使用 |
| 是否使用 Skill | 不使用 |
| 是否使用 Agent SDK | 不使用 |

选择原因：

1. 这个场景是一次性文本理解和结构化生成，不需要模型调用外部工具。
2. 飞书和 GitLab 操作必须由后端代码控制，不能交给模型自由调用。
3. Structured Outputs 能让模型输出稳定 JSON，方便后端校验和模板渲染。
4. 固定 `gpt-5.5` 可以减少输出风格漂移，便于验收。

### 7.2 Skill 和 MCP 到底是什么，这里为什么不用

| 名称 | 含义 | 本项目是否使用 | 原因 |
| --- | --- | --- | --- |
| OpenAI Skill | 给模型提供一组可复用能力、说明和资源，让模型在特定任务中按技能流程工作 | 不使用 | 当前不需要模型读文件、执行脚本或调用封装能力，只需要生成结构化计划 |
| MCP Server | Model Context Protocol 服务，把外部系统能力暴露成模型可调用工具 | 不使用 | 飞书和 GitLab 都涉及权限、幂等和审计，必须由后端代码调用 API |
| OpenAI Tools | Responses API 中可让模型调用的工具能力 | 不使用 | MVP 不让模型调用工具，避免不可控副作用 |
| Agent SDK | 用于多步骤工具调用、handoff、trace 的 agent 编排 | 不使用 | 当前流程固定：读取飞书、生成计划、写 GitLab，不需要 agent 自主规划 |

本项目的边界是：

```mermaid
flowchart LR
    A[后端读取飞书记录] --> B[后端字段映射和脱敏]
    B --> C[OpenAI gpt-5.5 生成 DeliveryPlanJson]
    C --> D[后端校验 JSON Schema]
    D --> E[后端渲染 GitLab Markdown]
    E --> F[后端调用 GitLab REST API]
```

AI 只是 `B -> C` 这一段，不直接碰飞书和 GitLab。

### 7.3 AI 输入结构

后端从飞书记录映射出 `DemandInput`，然后只把允许进入 AI 的字段传给模型。

```json
{
  "title": "导出任务支持失败重试",
  "background": "当前导出任务失败后需要人工重新发起",
  "description": "希望系统自动重试失败任务，并展示重试结果",
  "user_value": "降低人工操作成本，提高批量导出成功率",
  "type": "feature",
  "priority": "P1",
  "module": "export",
  "due_date": "2026-07-15"
}
```

不传给 AI 的字段：

1. `owner_email`：负责人邮箱只用于 GitLab 用户映射。
2. `project_key`：项目只用于 GitLab project 映射。
3. `gitlab_issue_iid`：只用于判断创建还是更新。
4. 飞书 `app_token`、`table_id`、`record_id`：只作为后端追踪元数据。
5. GitLab token、飞书 token、任何密钥：绝不传给 AI。

### 7.4 AI 输出结构

AI 必须输出 `DeliveryPlanJson`，后端不接受自由 Markdown。

```json
{
  "issue_title": "[P1][feature] 导出任务支持失败重试",
  "background": "当前导出任务失败后需要人工重新发起，影响批量导出场景下的处理效率。",
  "goal": "导出任务失败后，系统可以按配置自动重试，并在任务详情中展示每次重试结果。",
  "scope": [
    "支持导出任务失败后的自动重试",
    "支持配置最大重试次数",
    "支持查看每次重试时间、失败原因和最终状态"
  ],
  "out_of_scope": [
    "不调整现有导出文件格式",
    "不新增复杂的重试策略配置界面"
  ],
  "tasks": [
    {
      "title": "增加导出任务重试状态字段",
      "description": "记录当前重试次数、最后一次重试时间和最终失败原因。",
      "role": "backend"
    },
    {
      "title": "增加失败任务重试调度逻辑",
      "description": "任务失败后按配置进入重试流程，达到最大次数后停止。",
      "role": "backend"
    }
  ],
  "acceptance_criteria": [
    "当导出任务失败时，系统按配置自动重试。",
    "达到最大重试次数后，系统不再继续重试。",
    "用户可以看到每次重试的时间、结果和失败原因。"
  ],
  "risks": [
    "重试可能导致重复导出，需要保证任务幂等。",
    "大量失败任务同时重试可能造成任务表积压。"
  ],
  "open_questions": [
    "最大重试次数是否需要按项目配置？"
  ]
}
```

### 7.5 AI 输出 JSON Schema

```json
{
  "type": "object",
  "additionalProperties": false,
  "required": [
    "issue_title",
    "background",
    "goal",
    "scope",
    "out_of_scope",
    "tasks",
    "acceptance_criteria",
    "risks",
    "open_questions"
  ],
  "properties": {
    "issue_title": {
      "type": "string"
    },
    "background": {
      "type": "string"
    },
    "goal": {
      "type": "string"
    },
    "scope": {
      "type": "array",
      "items": { "type": "string" },
      "minItems": 1
    },
    "out_of_scope": {
      "type": "array",
      "items": { "type": "string" }
    },
    "tasks": {
      "type": "array",
      "minItems": 2,
      "maxItems": 8,
      "items": {
        "type": "object",
        "additionalProperties": false,
        "required": ["title", "description", "role"],
        "properties": {
          "title": { "type": "string" },
          "description": { "type": "string" },
          "role": {
            "type": "string",
            "enum": ["backend", "frontend", "qa", "devops", "product", "unknown"]
          }
        }
      }
    },
    "acceptance_criteria": {
      "type": "array",
      "items": { "type": "string" },
      "minItems": 2
    },
    "risks": {
      "type": "array",
      "items": { "type": "string" }
    },
    "open_questions": {
      "type": "array",
      "items": { "type": "string" }
    }
  }
}
```

后端校验规则：

1. JSON Schema 不通过，本次 AI 结果作废。
2. `tasks` 少于 2 条或多于 8 条，本次 AI 结果作废。
3. `acceptance_criteria` 必须是可验收句子，不能只有“体验良好”“符合预期”。
4. AI 失败或输出不合格时，使用基础模板创建 Issue，并添加 `ai::fallback` label。

### 7.6 Responses API 调用示例

```typescript
import OpenAI from 'openai';

const client = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY,
});

export async function generateDeliveryPlan(input: DemandInput) {
  const response = await client.responses.create({
    model: 'gpt-5.5',
    input: [
      {
        role: 'system',
        content: [
          {
            type: 'input_text',
            text: [
              '你是一个资深研发项目经理。',
              '你的任务是把飞书需求记录整理成 GitLab Issue 交付计划。',
              '不要判断需求是否应该做。',
              '不要编造输入中不存在的业务事实。',
              '如果信息不足，把问题写入 open_questions。',
              '验收标准必须可测试、可判断。',
              '只输出符合 JSON Schema 的结构化结果。'
            ].join('\n')
          }
        ]
      },
      {
        role: 'user',
        content: [
          {
            type: 'input_text',
            text: JSON.stringify(input, null, 2)
          }
        ]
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
  });

  const jsonText = response.output_text;
  return JSON.parse(jsonText) as DeliveryPlanJson;
}
```

### 7.7 Prompt 模板

MVP prompt 固定在代码或模板文件里，后续再版本化。

```text
你是一个资深研发项目经理。
请把输入的飞书需求记录整理为 GitLab Issue 交付计划。

边界：
1. 不判断需求是否应该做。
2. 不编造输入中不存在的业务背景、系统现状或技术方案。
3. 不修改 due_date、priority、type。
4. 不输出 Markdown。
5. 不调用工具。

生成要求：
1. background 复述并补齐需求背景，但不能新增事实。
2. goal 写成工程团队可以执行的目标。
3. scope 写本次要做的范围。
4. out_of_scope 写本次明确不做的内容。
5. tasks 拆成 2 到 8 个研发/测试/上线任务。
6. acceptance_criteria 必须可测试、可验收。
7. risks 写实现和上线风险。
8. open_questions 写缺失信息。
```

### 7.8 AI 失败降级策略

| 失败类型 | 处理方式 | GitLab 表现 | 飞书回写 |
| --- | --- | --- | --- |
| AI API 超时 | 重试 1 次，仍失败则使用基础模板 | 创建 Issue，添加 `ai::timeout` | 已同步，AI 生成超时 |
| AI 输出不合法 | 要求模型修复 JSON，仍失败则降级 | 创建 Issue，添加 `ai::invalid-output` | 已同步，AI 输出异常 |
| 内容安全拦截 | 不调用模型，使用基础模板 | 创建 Issue，添加 `ai::skipped` | 已同步，AI 已跳过 |
| 模型额度不足 | 降级基础模板，并告警 | 创建 Issue，添加 `ai::quota-exceeded` | 已同步，AI 额度不足 |

## 8. GitLab Issue 模板

```markdown
<!-- Source: Feishu Bitable -->
<!-- app_token: {{app_token}} -->
<!-- table_id: {{table_id}} -->
<!-- record_id: {{record_id}} -->

## 需求背景
{{background}}

## 目标
{{goal}}

## 范围
{{scope}}

## 任务拆解
{{tasks}}

## 验收标准
{{acceptance_criteria}}

## 风险点
{{risks}}

## 来源
- 飞书记录：{{feishu_record_url}}
- 需求负责人：{{owner}}
- 优先级：{{priority}}
- 期望完成时间：{{due_date}}
```

## 9. 事件订阅实现细节

```mermaid
flowchart LR
    A[飞书开放平台应用] --> B[配置事件订阅 URL]
    B --> C[后端 /webhooks/feishu]
    C --> D{回调类型}
    D -->|URL 校验| E[返回 challenge]
    D -->|记录变更事件| F[验签/解密]
    F --> G[解析 event_id 和 record_id]
    G --> H[写入 sync_event 表]
    H --> I[异步消费]
```

### 9.1 Webhook 接收逻辑

后端需要提供一个公网 HTTPS 地址，例如：

```text
POST https://example.com/webhooks/feishu
```

处理逻辑：

1. 如果是飞书开放平台的 URL 校验请求，返回请求中的 `challenge`。
2. 如果启用了加密，先用应用配置中的 `encrypt_key` 解密事件体。
3. 校验事件来源，避免外部伪造请求。
4. 解析事件中的：
   - `event_id`
   - `app_token`
   - `table_id`
   - `record_id`
   - `operator`
   - `event_time`
5. 将事件写入 PostgreSQL 任务表。
6. Webhook 立即返回成功，避免飞书因超时重试。

### 9.2 Webhook 接入技术栈

| 能力 | 推荐技术 | 说明 |
| --- | --- | --- |
| HTTP 接入 | NestJS Controller | 接收飞书事件回调 |
| 原始 body 读取 | raw-body / body-parser raw | 验签通常需要使用原始请求体 |
| 签名校验 | Node crypto | 校验飞书请求来源 |
| 事件解密 | AES 解密，使用飞书 encrypt_key | 开启事件加密后必须先解密再解析 |
| DTO 校验 | Zod | 防止脏数据进入同步链路 |
| 日志 | pino | 打印 event_id、record_id、trace_id，不打印密钥 |
| 任务落库 | PostgreSQL `sync_task` 表 | MVP 不引入外部队列 |

### 9.3 Webhook 处理伪代码

```typescript
@Post('/webhooks/feishu')
async handleFeishuWebhook(@Req() req: RawBodyRequest<Request>) {
  const rawBody = req.rawBody;
  const headers = req.headers;

  const payload = await this.feishuWebhookVerifier.verifyAndDecode({
    rawBody,
    headers,
  });

  if (payload.type === 'url_verification') {
    return { challenge: payload.challenge };
  }

  const event = normalizeFeishuEvent(payload);

  await this.syncEventRepository.insertIgnoreDuplicate({
    eventId: event.eventId,
    appToken: event.appToken,
    tableId: event.tableId,
    recordId: event.recordId,
    eventType: event.eventType,
    rawPayload: payload,
  });

  await this.syncTaskRepository.insertPendingTask({
    eventId: event.eventId,
    appToken: event.appToken,
    tableId: event.tableId,
    recordId: event.recordId,
  });

  return { code: 0 };
}
```

这里的重点是：

1. `verifyAndDecode` 只负责验证来源和解密。
2. `normalizeFeishuEvent` 只负责把飞书原始事件转换成系统内部统一事件。
3. `insertIgnoreDuplicate` 依赖数据库唯一索引处理重复事件。
4. `insertPendingTask` 只写任务表，不在 Webhook 请求里执行 AI 和 GitLab API。

### 9.4 为什么收到事件后还要再查一次记录

事件通常适合告诉系统“哪条记录变了”，但不应该作为唯一数据源。原因：

1. 事件体可能只包含记录 ID，不包含所有字段。
2. 同一条记录可能连续被修改多次。
3. 事件可能乱序到达。
4. AI 生成计划需要完整上下文。

所以正确方式是：

```mermaid
flowchart TD
    A[事件告诉系统 record_id 变了] --> B[系统调用飞书 API 查询完整记录]
    B --> C[拿最新字段值]
    C --> D[计算 hash]
    D --> E[决定创建/更新 GitLab Issue]
```

## 10. 轮询补偿实现细节

如果事件订阅不可用或不稳定，使用定时任务补偿。

```mermaid
flowchart TD
    A[定时任务启动] --> B[读取上次扫描时间]
    B --> C[查询多维表格记录列表]
    C --> D[筛选最近修改过的记录]
    D --> E[逐条计算内容 hash]
    E --> F{hash 是否变化}
    F -->|否| G[跳过]
    F -->|是| H[写入同步任务表]
    H --> I[更新扫描游标]
```

轮询建议：

| 项目 | 建议 |
| --- | --- |
| 扫描频率 | 1 到 5 分钟 |
| 判断依据 | 修改时间 + 内容 hash |
| 扫描范围 | 只扫描状态为“待同步/已同步/同步失败”的记录 |
| 防重复 | `record_id + content_hash` 唯一 |
| 失败处理 | 失败记录下次继续扫描 |

### 10.1 飞书 API 调用技术栈

| 能力 | 推荐技术 | 说明 |
| --- | --- | --- |
| API 调用 | 飞书 OpenAPI SDK / axios | SDK 不满足时直接封装 HTTP |
| token 管理 | PostgreSQL `feishu_token_cache` 表 | MVP 不引入 Redis，token 到期前刷新 |
| 限流处理 | Bottleneck | 飞书 API 有频率限制，需要客户端限流 |
| 重试 | p-retry | 只重试 429、5xx、网络抖动，不重试字段错误 |
| 分页读取 | cursor/page_token 循环 | 定时扫描必须正确处理分页 |
| 字段解析 | 统一 FieldMapper | 飞书字段有文本、人员、日期、单选、多选、URL 等不同结构 |

### 10.2 需要使用的飞书能力

| 场景 | 飞书能力 | 说明 |
| --- | --- | --- |
| 获取 token | `tenant_access_token` | 后端服务调用飞书 API 的凭证 |
| 读取单条记录 | 多维表格记录查询 API | 根据 `app_token`、`table_id`、`record_id` 获取最新记录 |
| 扫描记录列表 | 多维表格记录列表 API | 轮询补偿时按过滤条件读取记录 |
| 更新记录 | 多维表格记录更新 API | 回写 GitLab Issue 链接、状态、同步时间 |
| 事件订阅 | 飞书开放平台事件订阅 | 触发新增、修改、删除事件 |
| 人员信息 | 通讯录用户 API | 将飞书人员映射到邮箱或用户 ID |

### 10.3 飞书字段解析规则

| 飞书字段类型 | 后端解析结果 | 注意事项 |
| --- | --- | --- |
| 文本 | string | 去掉前后空白，保留换行 |
| 多行文本 | string | 作为 AI 主要上下文 |
| 单选 | string | 使用选项文本或稳定 key，不建议依赖显示颜色 |
| 多选 | string[] | 映射多个 label |
| 人员 | MVP 暂不使用 | MVP 使用“负责人邮箱”文本字段，降低人员字段解析复杂度 |
| 日期 | ISO date string | 统一转为 `YYYY-MM-DD` |
| URL | `{ text, link }` | 回写 Issue 链接时使用 |
| 关联记录 | record_id[] | 可用于项目、模块等复杂映射 |
| 公式 | string/number | 只读，不建议作为唯一业务判断依据 |

### 10.4 定时扫描过滤条件

轮询不应该每次全表无差别处理，建议只扫描这些记录：

1. 状态在 `待同步`、`已同步`、`同步失败`。
2. 最近修改时间大于上次扫描游标。
3. 或者最近同步失败且到了下一次重试时间。
4. 或者 `GitLab Issue ID` 为空但状态是 `待同步`。

扫描游标建议保存到数据库：

```sql
create table polling_cursor (
    id bigserial primary key,
    app_token varchar(128) not null,
    table_id varchar(128) not null,
    last_scanned_modified_at timestamptz,
    last_scanned_at timestamptz,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

create unique index uk_polling_cursor_table
    on polling_cursor(app_token, table_id);
```

## 11. 幂等设计

同一条飞书记录不能因为多次事件或多次轮询创建多个 GitLab Issue。

```mermaid
erDiagram
    FEISHU_RECORD_SYNC {
        string app_token
        string table_id
        string record_id
        string gitlab_project_id
        string gitlab_issue_iid
        string gitlab_issue_url
        string last_content_hash
        string last_sync_status
        datetime last_sync_at
    }

    SYNC_EVENT {
        string event_id
        string record_id
        string event_type
        string status
        datetime received_at
        datetime processed_at
    }

    FEISHU_RECORD_SYNC ||--o{ SYNC_EVENT : handles
```

关键规则：

1. `event_id` 唯一，重复事件直接忽略。
2. `record_id` 唯一绑定一个 GitLab `issue_iid`。
3. 如果飞书记录已有 `GitLab Issue ID`，只更新，不创建。
4. 如果 `content_hash` 没变，不更新 GitLab。
5. GitLab Issue 描述中保留 `record_id` 注释，数据库丢失时也能反查。

### 11.1 数据库技术栈与表设计

推荐使用 PostgreSQL，原因是：

1. 事件原始 payload 可以用 `jsonb` 保存，便于排查。
2. 唯一索引可以很好地支撑幂等。
3. 事务可以保证“保存映射”和“更新状态”的一致性。
4. 后续做统计报表时 SQL 能力足够。

核心表建议如下：

```sql
create table sync_event (
    id bigserial primary key,
    event_id varchar(128) not null,
    event_type varchar(128) not null,
    app_token varchar(128) not null,
    table_id varchar(128) not null,
    record_id varchar(128) not null,
    status varchar(32) not null default 'pending',
    retry_count int not null default 0,
    raw_payload jsonb not null,
    error_message text,
    received_at timestamptz not null default now(),
    processed_at timestamptz
);

create unique index uk_sync_event_event_id on sync_event(event_id);
create index idx_sync_event_record on sync_event(app_token, table_id, record_id);
create index idx_sync_event_status on sync_event(status, received_at);
```

```sql
create table sync_task (
    id bigserial primary key,
    event_id varchar(128),
    app_token varchar(128) not null,
    table_id varchar(128) not null,
    record_id varchar(128) not null,
    task_type varchar(64) not null default 'sync_feishu_record',
    status varchar(32) not null default 'pending',
    retry_count int not null default 0,
    next_run_at timestamptz not null default now(),
    locked_at timestamptz,
    locked_by varchar(128),
    error_message text,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

create unique index uk_sync_task_event
    on sync_task(event_id)
    where event_id is not null;

create index idx_sync_task_pick
    on sync_task(status, next_run_at, id);
```

```sql
create table feishu_record_sync (
    id bigserial primary key,
    app_token varchar(128) not null,
    table_id varchar(128) not null,
    record_id varchar(128) not null,
    gitlab_project_id bigint,
    gitlab_issue_iid bigint,
    gitlab_issue_url text,
    last_content_hash varchar(128),
    last_sync_status varchar(32) not null default 'never_synced',
    last_sync_summary text,
    last_error_message text,
    last_synced_at timestamptz,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

create unique index uk_feishu_record_sync_record
    on feishu_record_sync(app_token, table_id, record_id);

create unique index uk_feishu_record_sync_issue
    on feishu_record_sync(gitlab_project_id, gitlab_issue_iid)
    where gitlab_project_id is not null and gitlab_issue_iid is not null;
```

```sql
create table project_mapping (
    id bigserial primary key,
    feishu_project_key varchar(128) not null,
    gitlab_project_id bigint not null,
    gitlab_project_path text not null,
    enabled boolean not null default true,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

create unique index uk_project_mapping_feishu_project
    on project_mapping(feishu_project_key);
```

```sql
create table user_mapping (
    id bigserial primary key,
    feishu_user_id varchar(128),
    feishu_email varchar(256),
    gitlab_user_id bigint not null,
    gitlab_username varchar(128) not null,
    enabled boolean not null default true,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

create unique index uk_user_mapping_feishu_user
    on user_mapping(feishu_user_id)
    where feishu_user_id is not null;

create unique index uk_user_mapping_feishu_email
    on user_mapping(feishu_email)
    where feishu_email is not null;
```

```sql
create table sync_run_log (
    id bigserial primary key,
    event_id varchar(128),
    app_token varchar(128) not null,
    table_id varchar(128) not null,
    record_id varchar(128) not null,
    gitlab_project_id bigint,
    gitlab_issue_iid bigint,
    action varchar(32) not null,
    status varchar(32) not null,
    content_hash varchar(128),
    ai_model varchar(128),
    ai_latency_ms int,
    gitlab_latency_ms int,
    error_code varchar(128),
    error_message text,
    created_at timestamptz not null default now()
);

create index idx_sync_run_log_record on sync_run_log(app_token, table_id, record_id);
create index idx_sync_run_log_status on sync_run_log(status, created_at);
```

### 11.2 MVP 任务表处理方式

MVP 不引入 Redis、RabbitMQ 或 Kafka，直接用 PostgreSQL `sync_task` 做任务表。

Worker 每 10 秒执行一次：

```sql
with picked as (
    select id
    from sync_task
    where status = 'pending'
      and next_run_at <= now()
    order by id
    limit 10
    for update skip locked
)
update sync_task
set status = 'processing',
    locked_at = now(),
    locked_by = 'worker-1',
    updated_at = now()
where id in (select id from picked)
returning *;
```

处理结果：

| 结果 | `sync_task.status` | 处理方式 |
| --- | --- | --- |
| 成功 | `success` | 写入 `processed_at` 和同步日志 |
| 可重试失败 | `pending` | `retry_count + 1`，`next_run_at = now() + retry_delay` |
| 不可重试失败 | `failed` | 回写飞书失败原因 |
| 超过重试次数 | `failed` | 保留错误，等待人工重试 |

重试规则：

1. GitLab 429、5xx、网络超时可以重试。
2. 飞书 429、5xx、网络超时可以重试。
3. AI 超时可以重试 1 次。
4. 字段缺失、项目映射不存在、GitLab 403 不自动重试。
5. 每个任务最多重试 3 次。

## 12. 状态流转

```mermaid
stateDiagram-v2
    [*] --> Draft: 飞书记录新建
    Draft --> PendingSync: 状态改为待同步
    PendingSync --> Syncing: 收到事件或轮询发现
    Syncing --> Synced: GitLab 创建/更新成功
    Syncing --> Failed: 字段缺失/API失败/AI失败
    Failed --> PendingSync: 用户修正字段或系统重试
    Synced --> PendingSync: 飞书记录再次修改
    Synced --> Closed: GitLab Issue 关闭并回流
    Closed --> PendingSync: 需求重新打开
```

## 13. 异常处理

| 异常 | 处理方式 | 飞书回写 |
| --- | --- | --- |
| 必填字段缺失 | 不创建 Issue，记录失败原因 | 同步失败：缺少字段 |
| 找不到 GitLab 项目 | 不创建 Issue，通知管理员 | 同步失败：项目映射不存在 |
| 找不到负责人 | 创建 Issue，但不设置 assignee，添加待分配标签 | 已同步：负责人未映射 |
| AI 生成失败 | 使用基础模板创建 Issue，标记需人工补充 | 已同步：AI 计划生成失败 |
| GitLab API 失败 | 重试 3 次，仍失败则记录失败 | 同步失败：GitLab API 错误 |
| 飞书回写失败 | Issue 已创建，后台继续补偿回写 | 回写任务重试 |
| 重复事件 | 根据 event_id 忽略 | 不回写 |
| 乱序事件 | 以再次读取的飞书最新记录为准 | 正常同步 |

## 14. 权限与配置

### 14.1 飞书侧

需要准备：

1. 企业自建应用。
2. 多维表格读取权限。
3. 多维表格写入权限，用于回写 Issue 链接和同步状态。
4. 事件订阅权限。
5. 可访问后端服务的 HTTPS Webhook 地址。

#### 14.1.1 飞书事件订阅入口在哪里

入口在飞书开放平台的企业自建应用里：

![飞书开放平台入口：企业自建应用到进入应用](docs/images/feishu-open-platform-app-entry.svg)

操作路径：

```text
飞书开放平台 -> 开发者后台 -> 企业自建应用 -> 进入应用 -> 事件订阅
```

#### 14.1.2 Request URL 怎么填

![飞书事件订阅：Request URL、Encrypt Key、Verification Token](docs/images/feishu-event-subscription-url.svg)

MVP 推荐配置：

| 表单项 | 填写内容 | 说明 |
| --- | --- | --- |
| Request URL | `https://example.com/webhooks/feishu` | 换成线上后端服务的飞书事件接收接口 |
| Encrypt Key | 保存到 `FEISHU_ENCRYPT_KEY` | 开启事件加密后，后端用它解密事件体 |
| Verification Token | 保存到 `FEISHU_VERIFICATION_TOKEN` | 后端用它校验事件来源 |

保存 Request URL 前，后端必须先支持飞书的 URL 校验请求，也就是收到 `challenge` 后原样返回：

```text
POST /webhooks/feishu
```

#### 14.1.3 多维表格事件怎么选

![飞书事件订阅：添加多维表格记录事件并发布版本](docs/images/feishu-event-subscription-events.svg)

推荐先订阅和需求同步直接相关的事件：

| 事件类型 | 用途 |
| --- | --- |
| 多维表格记录新增 | 新需求创建后自动创建 GitLab Issue |
| 多维表格记录更新 | 需求字段修改后更新已有 GitLab Issue |
| 多维表格记录删除 | 可选，用于标记同步关系失效或停止同步 |

注意：飞书应用的权限、事件订阅、请求地址修改后，通常需要创建并发布应用版本，配置才会对线上租户生效。

### 14.2 GitLab 侧

需要准备：

1. GitLab access token。
2. 目标 project 的 Issue 创建和更新权限。
3. 用户映射表，例如飞书邮箱到 GitLab username/user_id。
4. label 规范，例如：
   - `source::feishu`
   - `priority::P0`
   - `type::feature`
   - `module::export`

### 14.3 GitLab API 技术栈

| 能力 | 推荐技术 | 说明 |
| --- | --- | --- |
| API 调用 | GitLab REST API v4 | Issue 创建、更新、查用户、查项目、查 label |
| SDK | `@gitbeaker/rest` / python-gitlab / Java HTTP Client | Node.js 可优先使用 GitBeaker |
| 鉴权 | Project Access Token / Group Access Token | 优先用最小权限 token，不建议使用个人全局 token |
| 限流处理 | 客户端 retry + backoff | 对 429 和 5xx 进行受控重试 |
| Webhook | GitLab Project Webhook | 接收 Issue close/reopen/comment 状态回流 |
| Markdown 渲染 | GitLab Flavored Markdown | Issue 描述使用 GitLab 支持的 Markdown 语法 |

### 14.4 GitLab 需要调用的接口

| 场景 | API | 方法 | 说明 |
| --- | --- | --- | --- |
| 创建 Issue | `/projects/:id/issues` | POST | 写入 title、description、labels、assignee_ids、due_date |
| 更新 Issue | `/projects/:id/issues/:issue_iid` | PUT | 修改标题、描述、标签、负责人、截止日期 |
| 查询 Issue | `/projects/:id/issues/:issue_iid` | GET | 更新前校验 Issue 是否存在 |
| 查询用户 | `/users?username=` 或 `/users?search=` | GET | 人员映射缺失时兜底查询 |
| 查询项目 | `/projects/:id` | GET | 校验 project_id 是否有效 |
| 查询 labels | `/projects/:id/labels` | GET | 创建前确认 label 是否存在 |
| 创建 label | `/projects/:id/labels` | POST | 可选能力，取决于团队规范 |
| 添加评论 | `/projects/:id/issues/:issue_iid/notes` | POST | 同步摘要、失败提醒、人工确认记录 |

### 14.5 Issue 更新边界

为了避免系统覆盖研发同学在 GitLab 中人工补充的内容，建议把 AI 生成区域包在固定 marker 中：

```markdown
<!-- feishu-ai-plan:start -->
## 需求背景
...

## 验收标准
...
<!-- feishu-ai-plan:end -->
```

更新策略：

1. 系统只替换 `feishu-ai-plan:start` 到 `feishu-ai-plan:end` 之间的内容。
2. marker 外的人工补充内容默认保留。
3. 如果 Issue 描述里没有 marker，说明可能被人工重写，系统不直接覆盖，改为添加评论提示。
4. 来源元数据用 HTML 注释保存，不影响页面阅读。
5. 标题、label、due_date、assignee 可以按配置决定是否每次覆盖。

### 14.6 Label 规范

建议建立稳定 label 体系：

| 类型 | 示例 | 来源 |
| --- | --- | --- |
| 来源 | `source::feishu` | 固定添加 |
| 需求类型 | `type::feature`、`type::bug`、`type::improvement` | 飞书“需求类型”字段 |
| 优先级 | `priority::P0`、`priority::P1`、`priority::P2` | 飞书“优先级”字段 |
| 模块 | `module::export`、`module::auth` | 飞书“模块”字段 |
| AI 状态 | `ai::generated`、`ai::fallback` | AI 生成结果 |
| 分配状态 | `assignee::unmapped` | 找不到负责人时添加 |
| 同步状态 | `sync::from-feishu` | 标识系统同步来源 |

### 14.7 GitLab Webhook 回流

为了形成闭环，建议配置 GitLab Project Webhook：

#### 14.7.1 GitLab Webhook 在哪里配置

入口在目标项目的左侧菜单：

![GitLab Webhook 入口：Settings 到 Webhooks](docs/images/gitlab-webhook-project-settings.svg)

操作路径：

```text
GitLab 项目 -> Settings -> Webhooks
```

如果项目左侧菜单没有展开 `Settings`，先确认当前账号至少有目标项目的 Maintainer 权限；普通 Reporter/Developer 角色通常看不到完整 Webhook 配置入口。

#### 14.7.2 新增 Webhook 表单怎么填

![GitLab Webhook 表单：URL、Secret token、Issue events](docs/images/gitlab-webhook-form.svg)

MVP 推荐只配置 Issue 相关事件：

| 表单项 | 填写内容 | 说明 |
| --- | --- | --- |
| URL | `https://example.com/webhooks/gitlab` | 换成线上后端服务的 GitLab 回流接口 |
| Secret token | 随机密钥，例如环境变量 `GITLAB_WEBHOOK_SECRET` | 后端用它校验 `X-Gitlab-Token`，防止伪造回调 |
| Trigger | 勾选 `Issue events` | 只接收 Issue opened/updated/closed/reopened 这类变化 |
| SSL verification | 开启 | 生产环境必须使用可信 HTTPS 证书 |

本项目对应的后端接口是：

```text
POST /webhooks/gitlab
```

#### 14.7.3 保存后怎么测试

![GitLab Webhook 测试：Test 到 Issue events](docs/images/gitlab-webhook-test.svg)

保存 Webhook 后，在 Webhook 列表里点击 `Test`，选择 `Issue events`。期望结果：

1. GitLab 页面显示测试请求成功。
2. 后端日志能看到一次 `POST /webhooks/gitlab`。
3. 后端根据 `X-Gitlab-Token` 校验密钥。
4. 回调事件入库或进入任务表，重复测试不会重复回写飞书。

| GitLab 事件 | 回流到飞书 | 说明 |
| --- | --- | --- |
| Issue opened | 状态 = 已同步 | 可选，通常创建时已经回写 |
| Issue closed | 状态 = 已关闭 | 让需求方在飞书里看到交付完成 |
| Issue reopened | 状态 = 待同步或重新打开 | 取决于团队流程 |
| Issue updated | 最后同步摘要 | 可记录标题、label、负责人变化 |
| Issue comment | 最新评论摘要 | 可选，避免飞书表格过载 |

回流时同样需要幂等：

1. GitLab webhook 的事件 ID 或 payload hash 要去重。
2. 根据 Issue 描述里的 `record_id` 或数据库映射反查飞书记录。
3. 只回写状态类字段，不把 GitLab Issue 全量内容覆盖回飞书。

## 15. 推荐后端接口

```text
POST /webhooks/feishu
  接收飞书事件回调

POST /sync/events/{event_id}/retry
  手动重试某个事件

POST /sync/records/{record_id}
  手动同步某条飞书记录

GET /sync/records/{record_id}
  查看同步状态

POST /webhooks/gitlab
  接收 GitLab Issue 状态变化并回写飞书
```

### 15.1 后端模块拆分

如果使用 NestJS，建议模块拆分如下：

```text
src/
  app.module.ts
  config/
    config.module.ts
    env.schema.ts
  common/
    logger/
    tracing/
    errors/
  feishu/
    feishu.module.ts
    feishu.client.ts
    feishu-token.service.ts
    feishu-field.mapper.ts
    feishu-webhook.verifier.ts
  gitlab/
    gitlab.module.ts
    gitlab.client.ts
    gitlab-issue.service.ts
    gitlab-webhook.verifier.ts
  ai/
    ai.module.ts
    ai.client.ts
    plan-generator.service.ts
    prompt-template.service.ts
  sync/
    sync.module.ts
    sync-event.controller.ts
    sync-worker.processor.ts
    sync-record.service.ts
    sync-idempotency.service.ts
    sync-writeback.service.ts
  polling/
    polling.module.ts
    feishu-polling.scheduler.ts
  persistence/
    prisma.service.ts
    repositories/
  observability/
    metrics.controller.ts
    health.controller.ts
```

模块职责：

| 模块 | 责任 | 不应该做的事 |
| --- | --- | --- |
| `feishu` | 飞书鉴权、记录读取、字段解析、记录回写 | 不直接创建 GitLab Issue |
| `gitlab` | GitLab Issue、用户、label、webhook | 不理解飞书字段结构 |
| `ai` | 生成交付计划、校验 AI 输出、降级 | 不调用飞书和 GitLab |
| `sync` | 编排完整同步流程、幂等、状态流转 | 不直接拼外部 API URL |
| `polling` | 定时扫描和补偿任务 | 不处理 Webhook challenge |
| `observability` | health、metrics、trace | 不承载业务逻辑 |

### 15.2 关键环境变量

```bash
APP_ENV=production
APP_PORT=3000

DATABASE_URL=postgresql://user:password@postgres:5432/lark_to_gitlab

FEISHU_APP_ID=cli_xxx
FEISHU_APP_SECRET=xxx
FEISHU_VERIFICATION_TOKEN=xxx
FEISHU_ENCRYPT_KEY=xxx

GITLAB_BASE_URL=https://gitlab.example.com
GITLAB_TOKEN=xxx

OPENAI_API_KEY=xxx
OPENAI_BASE_URL=https://api.openai.com/v1
OPENAI_MODEL=gpt-5.5

SYNC_WORKER_ENABLED=true
SYNC_WORKER_BATCH_SIZE=10
SYNC_POLLING_INTERVAL_SECONDS=300
LOG_LEVEL=info
```

配置原则：

1. 密钥只放环境变量或 Secret，不写入 Markdown、代码仓库、镜像。
2. `app_token`、`table_id`、`project_id` 这类业务映射放数据库配置表。
3. AI prompt 模板可以放 Git 仓库，但要有版本号。
4. 每个环境使用独立飞书应用和 GitLab token。

### 15.3 Docker Compose 示例

```yaml
services:
  api:
    image: lark-to-gitlab:latest
    command: npm run start:prod
    env_file: .env
    ports:
      - "3000:3000"
    depends_on:
      - postgres

  postgres:
    image: postgres:16
    environment:
      POSTGRES_DB: lark_to_gitlab
      POSTGRES_USER: app
      POSTGRES_PASSWORD: app_password
    volumes:
      - postgres_data:/var/lib/postgresql/data

volumes:
  postgres_data:
```

MVP 先把 Webhook、任务 worker、轮询补偿放在同一个 NestJS 进程里。后续当任务量上来，再拆独立 worker 服务。

### 15.4 GitLab CI 示例

```yaml
stages:
  - test
  - build
  - deploy

test:
  stage: test
  image: node:20
  script:
    - npm ci
    - npm run lint
    - npm run test

build:
  stage: build
  image: docker:stable
  services:
    - docker:dind
  script:
    - docker build -t $CI_REGISTRY_IMAGE:$CI_COMMIT_SHA .
    - docker push $CI_REGISTRY_IMAGE:$CI_COMMIT_SHA

deploy:
  stage: deploy
  script:
    - echo "deploy image $CI_REGISTRY_IMAGE:$CI_COMMIT_SHA"
  only:
    - main
```

## 16. 推荐交付里程碑

```mermaid
gantt
    title 飞书多维表格到 GitLab Issue MVP 交付计划
    dateFormat  YYYY-MM-DD
    section MVP
    飞书字段和映射表设计       :a1, 2026-06-18, 2d
    飞书 Webhook 接入          :a2, after a1, 2d
    PostgreSQL 任务表和幂等     :a3, after a2, 2d
    OpenAI gpt-5.5 结构化生成  :a4, after a3, 2d
    GitLab Issue 创建和更新     :a5, after a4, 2d
    飞书回写和失败降级          :a6, after a5, 2d
    MVP 联调和验收              :a7, after a6, 2d
    section MVP 后
    GitLab 状态回流             :b1, after a7, 2d
    独立队列和 worker 拆分      :b2, after b1, 3d
    完整监控告警                :b3, after b2, 2d
```

## 17. 最终交付形态

交付完成后，用户的使用方式应该是：

1. 在飞书多维表格新增或修改需求。
2. 将状态改为“待同步”。
3. 系统收到事件或轮询发现变化。
4. AI 自动生成交付计划。
5. GitLab 自动创建或更新 Issue。
6. 飞书记录中自动出现 Issue 链接。
7. GitLab Issue 状态变化后，回写飞书状态。

最终形成闭环：

```mermaid
flowchart LR
    A[飞书录入需求] --> B[AI 生成计划]
    B --> C[GitLab 执行交付]
    C --> D[状态回流飞书]
    D --> E[复盘优化模板]
    E --> A
```

## 18. 测试与验收方案

这类系统不能只测“创建 Issue 成功”，还要覆盖重复事件、乱序事件、AI 失败、GitLab 限流、飞书回写失败等真实场景。

### 18.1 测试技术栈

| 测试类型 | 推荐技术 | 覆盖内容 |
| --- | --- | --- |
| 单元测试 | Jest | 字段映射、hash、模板渲染、状态判断 |
| 集成测试 | Testcontainers | PostgreSQL、任务表、事务 |
| API Mock | nock | 飞书 API、GitLab API、OpenAI Responses API |
| 契约测试 | JSON Schema snapshots | AI 输出结构、Webhook payload |
| E2E 测试 | Docker Compose + 测试表格/测试项目 | 从飞书事件到 GitLab Issue 的完整流程 |
| 负载测试 | k6 | Webhook QPS、任务表积压、外部 API 限流 |

### 18.2 必测用例

| 用例 | 输入 | 期望结果 |
| --- | --- | --- |
| 新需求创建 | 飞书新增完整记录 | GitLab 创建 Issue，飞书回写链接 |
| 需求更新 | 已绑定 issue_iid 的记录被修改 | GitLab 更新 Issue 指定区域，不重复创建 |
| 重复事件 | 同一 event_id 投递两次 | 只处理一次 |
| 内容未变 | 不同 event_id 但内容 hash 相同 | 不更新 GitLab |
| 必填字段缺失 | 缺少标题或描述 | 不创建 Issue，飞书回写失败原因 |
| 负责人未映射 | 飞书人员找不到 GitLab 用户 | 创建 Issue，不设置 assignee，添加 label |
| GitLab token 无权限 | GitLab 返回 401/403 | 同步失败，记录错误，触发告警 |
| GitLab 限流 | GitLab 返回 429 | 自动退避重试 |
| AI 超时 | AI API 超时 | 使用基础模板创建 Issue，标记 AI 失败 |
| 飞书回写失败 | Issue 已创建但回写 API 失败 | 保留 Issue，回写任务重试 |
| Webhook 服务重启 | 事件已入库但未处理 | Worker 恢复后继续消费 |
| 轮询补偿 | 人工关闭事件订阅后修改记录 | 定时扫描发现变化并同步 |
| GitLab 关闭 Issue | Issue closed webhook | 飞书状态更新为已关闭 |

### 18.3 验收标准

第一期上线验收建议：

1. 飞书新增一条完整需求后，1 分钟内创建 GitLab Issue。
2. 飞书修改已同步需求后，只更新原 Issue，不创建重复 Issue。
3. 同一条事件重复投递 10 次，GitLab 只产生 1 个 Issue。
4. 必填字段缺失时，飞书能看到明确失败原因。
5. AI API 不可用时，系统仍能创建基础 Issue。
6. GitLab Issue 关闭后，飞书状态能回写为已关闭。
7. 系统日志能通过 `record_id` 查到完整处理链路。
8. 指标中能看到同步成功率、失败率、平均耗时、任务表积压。

## 19. 监控与告警

### 19.1 指标技术栈

| 能力 | 推荐技术 | 指标示例 |
| --- | --- | --- |
| 指标采集 | Prometheus client | `sync_success_total`、`sync_failed_total` |
| 仪表盘 | Grafana | 成功率、失败原因、任务表积压、API 耗时 |
| 日志 | pino JSON 日志 | 按 record_id、event_id、issue_iid 检索 |
| 告警 | Grafana Alerting | 失败率过高、任务积压、外部 API 错误 |

### 19.2 核心指标

| 指标 | 类型 | 含义 |
| --- | --- | --- |
| `feishu_webhook_received_total` | counter | 收到的飞书事件数 |
| `sync_event_deduplicated_total` | counter | 被去重的事件数 |
| `sync_record_success_total` | counter | 成功同步记录数 |
| `sync_record_failed_total` | counter | 同步失败记录数 |
| `sync_record_duration_seconds` | histogram | 单条记录同步耗时 |
| `ai_generation_duration_seconds` | histogram | AI 生成耗时 |
| `ai_generation_failed_total` | counter | AI 失败次数 |
| `gitlab_api_failed_total` | counter | GitLab API 失败次数 |
| `feishu_api_failed_total` | counter | 飞书 API 失败次数 |
| `sync_task_pending_total` | gauge | 待处理任务数 |
| `sync_task_failed_total` | gauge | 失败任务数 |

### 19.3 告警规则建议

| 告警 | 触发条件 | 处理 |
| --- | --- | --- |
| 同步失败率过高 | 10 分钟内失败率 > 10% | 检查飞书、GitLab、AI API 状态 |
| 任务表积压 | pending tasks > 100 持续 10 分钟 | 检查 worker 是否运行或降低外部 API 耗时 |
| GitLab 权限失败 | 401/403 连续出现 | 检查 token 权限和有效期 |
| 飞书 token 获取失败 | token API 失败持续 5 分钟 | 检查 app_id/app_secret |
| AI 生成失败突增 | AI 失败率 > 20% | 检查模型服务、prompt、输出 schema |
| 回写失败积压 | writeback failed jobs > 50 | 检查飞书表格权限和字段配置 |

## 20. MVP 落地计划

### 20.1 第一版：带 AI 的最小闭环

目标是一次性交付最小可用闭环：飞书记录变更后，后端读取完整字段，使用 `gpt-5.5` 生成结构化交付计划，然后创建或更新 GitLab Issue，并把结果回写飞书。

技术栈：

| 模块 | 技术 |
| --- | --- |
| Webhook API | NestJS |
| 数据库 | PostgreSQL |
| 任务处理 | PostgreSQL `sync_task` 任务表 |
| GitLab 集成 | GitLab REST API |
| 飞书集成 | 飞书 OpenAPI |
| AI 生成 | OpenAI Responses API + `gpt-5.5` + Structured Outputs |
| 输出校验 | JSON Schema + Zod |
| 模板渲染 | Handlebars |
| 部署 | Docker Compose |

交付内容：

1. 飞书事件订阅。
2. Webhook challenge、验签、解密。
3. 写入 `sync_event` 和 `sync_task`。
4. Worker 从 PostgreSQL 任务表取任务。
5. 读取飞书完整记录。
6. 按配置表完成字段、项目、label、负责人映射。
7. 用 `gpt-5.5` 生成 `DeliveryPlanJson`。
8. 用 JSON Schema 校验 AI 输出。
9. 用 Handlebars 渲染 GitLab Issue Markdown。
10. 创建或更新 GitLab Issue。
11. 保存 `record_id -> gitlab_project_id + issue_iid` 映射。
12. 回写飞书 Issue 链接、同步状态、同步时间。
13. AI 失败时使用基础模板降级创建 Issue。

### 20.2 MVP 后再做

这些能力不放进第一版：

| 能力 | 放后原因 |
| --- | --- |
| GitLab 状态回流飞书 | 第一版先打通正向同步 |
| 独立 Redis 队列 | PostgreSQL 任务表足够 MVP 使用 |
| 多模型选择 | 固定 `gpt-5.5` 更利于验收 |
| 外部 MCP Server | 外部系统调用由后端代码负责更安全 |
| OpenAI Skill | 当前 AI 只做结构化生成，不需要技能包 |
| 自动创建 label | 先要求 GitLab label 预置，避免权限扩大 |
| 复杂监控栈 | MVP 先保留 JSON 日志和基础指标 |

## 21. 风险与取舍

| 风险 | 影响 | 应对 |
| --- | --- | --- |
| 飞书事件丢失或延迟 | 需求不能及时同步 | 保留轮询补偿 |
| 外部 API 限流 | 同步延迟或失败 | PostgreSQL 任务表控制重试节奏，API 客户端做限流 |
| AI 输出不稳定 | Issue 内容质量波动 | JSON Schema、prompt 版本化、失败降级 |
| 重复创建 Issue | 研发执行混乱 | record_id 唯一映射、content_hash、Issue 注释反查 |
| 覆盖人工修改 | GitLab 中人工补充丢失 | 只更新 marker 区域 |
| 人员映射不准 | Issue 分配错误 | 独立用户映射表，未映射时不强行分配 |
| 密钥泄露 | 飞书/GitLab 权限风险 | Secret 管理、最小权限 token、日志脱敏 |
| 表格字段频繁改名 | 同步失败 | 字段配置表、字段 ID 优先于字段名 |

## 22. 最小可行版本清单

如果只做一个最小可用版本，必须包含：

1. 一个后端 Webhook 服务。
2. 一个基于 PostgreSQL `sync_task` 的同步 Worker。
3. PostgreSQL 保存事件和映射。
4. 飞书记录读取和回写。
5. GitLab Issue 创建和更新。
6. OpenAI Responses API + `gpt-5.5` 生成 `DeliveryPlanJson`。
7. Structured Outputs JSON Schema 校验。
8. Handlebars 渲染 GitLab Issue Markdown。
9. 基础 Issue Markdown 降级模板。
10. 幂等：`event_id`、`record_id`、`content_hash`。
11. 手动重试接口。
12. 基础日志和失败原因回写。

AI 是这个 MVP 的必含能力，不放到第二期。MVP 只是不使用 MCP、Skill、Agent SDK 和多模型路由。
