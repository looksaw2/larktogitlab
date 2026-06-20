import { createHmac } from 'node:crypto';

export function parseFeishuWebhookPayload(payload) {
  if (payload.type === 'url_verification' || payload.challenge) {
    return { kind: 'challenge', challenge: payload.challenge };
  }

  const header = payload.header ?? {};
  const event = payload.event ?? {};
  const appToken = event.app_token ?? event.appToken ?? event.app?.token;
  const tableId = event.table_id ?? event.tableId;
  const recordId = event.record_id ?? event.recordId;

  if (!appToken || !tableId || !recordId) {
    throw new Error('飞书事件缺少 app_token/table_id/record_id');
  }

  return {
    kind: 'record_event',
    eventId: header.event_id ?? payload.event_id ?? `${appToken}:${tableId}:${recordId}:${Date.now()}`,
    eventType: header.event_type ?? payload.event_type ?? 'bitable.record.changed',
    appToken,
    tableId,
    recordId,
    rawPayload: payload
  };
}

export function verifyFeishuSignature({ rawBody, timestamp, nonce, signature, encryptKey }) {
  if (!signature || !encryptKey) return true;
  const base = `${timestamp}${nonce}${encryptKey}${rawBody}`;
  const expected = createHmac('sha256', encryptKey).update(base).digest('base64');
  return expected === signature;
}
