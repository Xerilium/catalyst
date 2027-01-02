/**
 * The port of the last start, kept in the user data folder: the same port gives the page the same address, so its saved state stays.
 * @req FR:reactor/app/host.port
 */
import { readFileSync, writeFileSync } from 'node:fs';

export function readPort(file: string): number | undefined {
  try {
    const { port } = JSON.parse(readFileSync(file, 'utf8')) as { port?: unknown };
    return typeof port === 'number' && Number.isInteger(port) && port > 0 && port < 65536 ? port : undefined;
  } catch { return undefined; }
}

export function savePort(file: string, origin: string): void {
  try { writeFileSync(file, JSON.stringify({ port: Number(new URL(origin).port) })); } catch { /* the next start takes a new port */ }
}

/**
 * How the host takes the port. The first start may move to a free one; a restart keeps the address of the open window, or fails and tells the owner.
 * @req FR:reactor/app/host.isolated
 */
export const portOptions = (port: number | undefined, restarted: boolean): { port?: number; reuse?: boolean } => (port ? { port, reuse: !restarted } : {});
