import type { WriteError } from '@xerilium/catalyst-queue/write';

/** A refusal the route turns into an HTTP status and a plain message. */
export class ActionError extends Error {
  constructor(public status: number, message: string, public detail: Record<string, unknown> = {}) { super(message); }
}

/** The status an `ActionError` takes for a refusal from GitHub. */
export const statusOf = (e: WriteError): number => (e.status === 401 ? 401 : e.status >= 500 ? 502 : 409);
