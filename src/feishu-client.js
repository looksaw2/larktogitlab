import { requestJson } from './http-client.js';

export class FeishuClient {
  constructor({
    appId = process.env.FEISHU_APP_ID,
    appSecret = process.env.FEISHU_APP_SECRET,
    baseUrl = process.env.FEISHU_BASE_URL ?? 'https://open.feishu.cn/open-apis',
    fetch
  } = {}) {
    this.appId = appId;
    this.appSecret = appSecret;
    this.baseUrl = baseUrl.replace(/\/$/, '');
    this.fetch = fetch;
    this.token = null;
    this.tokenExpiresAt = 0;
  }

  async getRecord({ appToken, tableId, recordId }) {
    const token = await this.getTenantAccessToken();
    const data = await requestJson(
      `${this.baseUrl}/bitable/v1/apps/${appToken}/tables/${tableId}/records/${recordId}`,
      { headers: { Authorization: `Bearer ${token}` }, fetch: this.fetch }
    );
    return {
      appToken,
      tableId,
      recordId,
      fields: data.data?.record?.fields ?? data.data?.fields ?? {}
    };
  }

  async writeBack({ appToken, tableId, recordId }, fields) {
    const token = await this.getTenantAccessToken();
    await requestJson(
      `${this.baseUrl}/bitable/v1/apps/${appToken}/tables/${tableId}/records/${recordId}`,
      {
        method: 'PUT',
        headers: { Authorization: `Bearer ${token}` },
        body: { fields },
        fetch: this.fetch
      }
    );
  }

  async getTenantAccessToken() {
    if (this.token && Date.now() < this.tokenExpiresAt) return this.token;
    const data = await requestJson(`${this.baseUrl}/auth/v3/tenant_access_token/internal`, {
      method: 'POST',
      body: { app_id: this.appId, app_secret: this.appSecret },
      fetch: this.fetch
    });
    this.token = data.tenant_access_token;
    this.tokenExpiresAt = Date.now() + Math.max((data.expire ?? 7200) - 60, 60) * 1000;
    return this.token;
  }
}
