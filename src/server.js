import { createServer } from 'node:http';
import { loadMappings } from './config.js';
import { FeishuClient } from './feishu-client.js';
import { parseFeishuWebhookPayload, verifyFeishuSignature } from './feishu-webhook.js';
import { GitLabClient } from './gitlab-client.js';
import { OpenAIDeliveryPlanClient } from './openai-delivery-plan-client.js';
import { Postgres } from './postgres.js';
import { PostgresRepository } from './postgres-repository.js';
import { SyncService } from './sync-service.js';
import { runWorkerOnce } from './worker-runner.js';

const port = Number(process.env.APP_PORT ?? 3000);
const repository = new PostgresRepository(new Postgres());
const syncService = new SyncService({
  repository,
  feishuClient: new FeishuClient(),
  gitlabClient: new GitLabClient(),
  aiClient: new OpenAIDeliveryPlanClient(),
  mappings: loadMappings()
});

if (process.env.SYNC_WORKER_ENABLED !== 'false') {
  setInterval(() => {
    runWorkerOnce({ repository, syncService }).catch((error) => {
      console.error(JSON.stringify({ level: 'error', message: error.message, stack: error.stack }));
    });
  }, Number(process.env.SYNC_POLLING_INTERVAL_SECONDS ?? 10) * 1000);
}

createServer(async (req, res) => {
  try {
    if (req.method === 'GET' && req.url === '/healthz') {
      return sendJson(res, 200, { ok: true });
    }

    if (req.method === 'POST' && req.url === '/webhooks/feishu') {
      const rawBody = await readBody(req);
      const verified = verifyFeishuSignature({
        rawBody,
        timestamp: req.headers['x-lark-request-timestamp'],
        nonce: req.headers['x-lark-request-nonce'],
        signature: req.headers['x-lark-signature'],
        encryptKey: process.env.FEISHU_ENCRYPT_KEY
      });
      if (!verified) return sendJson(res, 401, { error: 'invalid signature' });

      const parsed = parseFeishuWebhookPayload(JSON.parse(rawBody));
      if (parsed.kind === 'challenge') return sendJson(res, 200, { challenge: parsed.challenge });

      await repository.insertEvent(parsed);
      await repository.insertTask(parsed);
      return sendJson(res, 200, { code: 0 });
    }

    sendJson(res, 404, { error: 'not found' });
  } catch (error) {
    console.error(JSON.stringify({ level: 'error', message: error.message, stack: error.stack }));
    sendJson(res, 500, { error: error.message });
  }
}).listen(port, () => {
  console.log(JSON.stringify({ level: 'info', message: `server listening on ${port}` }));
});

function sendJson(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => resolve(body));
    req.on('error', reject);
  });
}
