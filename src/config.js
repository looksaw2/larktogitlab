import { readFileSync } from 'node:fs';

export function loadMappings(path = process.env.MAPPINGS_FILE ?? 'mappings.example.json') {
  return JSON.parse(readFileSync(path, 'utf8'));
}
