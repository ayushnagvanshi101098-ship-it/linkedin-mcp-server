// src/types/errors.ts
export class LinkedInMcpError extends Error {
  constructor(
    message: string,
    public hint?: string,
    public diagnosticsPath?: string,
  ) {
    super(message);
    this.name = this.constructor.name;
  }
}

export class AuthExpiredError extends LinkedInMcpError {}
export class ScrapeAuthError extends LinkedInMcpError {}
export class RateLimitedError extends LinkedInMcpError {}
export class ScopeGatedError extends LinkedInMcpError {}
export class BrowserNotReadyError extends LinkedInMcpError {}
export class TargetNotFoundError extends LinkedInMcpError {}
export class ConfirmationRequiredError extends LinkedInMcpError {}
