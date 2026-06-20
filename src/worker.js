import { loadMappings } from './config.js';
import { FeishuClient } from './feishu-client.js';
import { GitLabClient } from './gitlab-client.js';
import { OpenAIDeliveryPlanClient } from './openai-delivery-plan-client.js';
import { Postgres } from './postgres.js';
import { PostgresRepository } from './postgres-repository.js';
import { SyncService } from './sync-service.js';
import { runWorkerOnce } from './worker-runner.js';

const repository = new PostgresRepository(new Postgres());
const syncService = new SyncService({
  repository,
  feishuClient: new FeishuClient(),
  gitlabClient: new GitLabClient(),
  aiClient: new OpenAIDeliveryPlanClient(),
  mappings: loadMappings()
});

const count = await runWorkerOnce({ repository, syncService });
console.log(JSON.stringify({ level: 'info', message: 'worker run complete', tasks: count }));
