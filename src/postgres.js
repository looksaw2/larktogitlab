import { spawn } from 'node:child_process';

export class Postgres {
  constructor({ databaseUrl = process.env.DATABASE_URL } = {}) {
    if (!databaseUrl) throw new Error('缺少 DATABASE_URL');
    this.databaseUrl = databaseUrl;
  }

  async query(sql, params = []) {
    const args = [this.databaseUrl, '-X', '-q', '-t', '-A', '-F', '\t', '-c', sqlWithParams(sql, params)];
    const output = await run('psql', args);
    return parseRows(output);
  }
}

function sqlWithParams(sql, params) {
  return params.reduce((acc, value, index) => {
    return acc.replaceAll(`$${index + 1}`, literal(value));
  }, sql);
}

function literal(value) {
  if (value === null || value === undefined) return 'null';
  if (typeof value === 'number') return String(value);
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  return `'${String(value).replaceAll("'", "''")}'`;
}

function parseRows(output) {
  return output
    .trim()
    .split('\n')
    .filter(Boolean)
    .map((line) => line.split('\t'));
}

function run(command, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) resolve(stdout);
      else reject(new Error(stderr || `${command} exited with ${code}`));
    });
  });
}
