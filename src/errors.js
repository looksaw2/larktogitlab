export class ValidationError extends Error {
  constructor(message, details = {}) {
    super(message);
    this.name = 'ValidationError';
    this.details = details;
  }
}

export class ExternalApiError extends Error {
  constructor(message, { status, body } = {}) {
    super(message);
    this.name = 'ExternalApiError';
    this.status = status;
    this.body = body;
  }
}
