import { requestJson } from './http-client.js';

export class GitLabClient {
  constructor({
    token = process.env.GITLAB_TOKEN,
    baseUrl = process.env.GITLAB_BASE_URL,
    fetch
  } = {}) {
    if (!baseUrl) throw new Error('缺少 GITLAB_BASE_URL');
    this.token = token;
    this.baseUrl = baseUrl.replace(/\/$/, '');
    this.fetch = fetch;
  }

  async createIssue(projectId, input) {
    return requestJson(`${this.baseUrl}/api/v4/projects/${encodeURIComponent(projectId)}/issues`, {
      method: 'POST',
      headers: { 'PRIVATE-TOKEN': this.token },
      body: normalizeIssueInput(input),
      fetch: this.fetch
    });
  }

  async updateIssue(projectId, issueIid, input) {
    return requestJson(`${this.baseUrl}/api/v4/projects/${encodeURIComponent(projectId)}/issues/${issueIid}`, {
      method: 'PUT',
      headers: { 'PRIVATE-TOKEN': this.token },
      body: normalizeIssueInput(input),
      fetch: this.fetch
    });
  }
}

function normalizeIssueInput(input) {
  return {
    title: input.title,
    description: input.description,
    labels: input.labels?.join(','),
    assignee_ids: input.assignee_ids,
    due_date: input.due_date
  };
}
