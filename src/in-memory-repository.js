export class InMemoryRepository {
  constructor() {
    this.events = new Map();
    this.tasks = new Map();
    this.recordSyncs = new Map();
    this.writeBacks = [];
    this.logs = [];
    this.nextTaskId = 1;
  }

  async insertEvent(event) {
    if (this.events.has(event.eventId)) return { inserted: false };
    this.events.set(event.eventId, { ...event, status: 'pending' });
    return { inserted: true };
  }

  async insertTask(task) {
    const id = this.nextTaskId++;
    this.tasks.set(id, { id, status: 'pending', retryCount: 0, ...task });
    return this.tasks.get(id);
  }

  async getRecordSync(recordRef) {
    return this.recordSyncs.get(recordKey(recordRef));
  }

  async saveRecordSync(sync) {
    this.recordSyncs.set(recordKey(sync), sync);
    return sync;
  }

  async insertRunLog(log) {
    this.logs.push(log);
  }
}

export function recordKey({ appToken, tableId, recordId }) {
  return `${appToken}:${tableId}:${recordId}`;
}
