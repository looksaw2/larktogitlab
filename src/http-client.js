import { ExternalApiError } from './errors.js';

export async function requestJson(url, { method = 'GET', headers = {}, body, fetch: fetchImpl = globalThis.fetch } = {}) {
  const response = await fetchImpl(url, {
    method,
    headers: {
      Accept: 'application/json',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...headers
    },
    body: body ? JSON.stringify(body) : undefined
  });
  const text = await response.text();
  const data = text ? JSON.parse(text) : {};
  if (!response.ok) {
    throw new ExternalApiError(`HTTP ${method} ${url} failed: ${response.status}`, {
      status: response.status,
      body: data
    });
  }
  return data;
}
