import { now } from "../platform/clock";

const SESSION_MS = 30 * 60 * 1_000;

export type Session = { customerId: string; startedAt: number };

export function startSession(customerId: string): Session {
  return { customerId, startedAt: now() };
}

export function isActive(session: Session): boolean {
  return now() - session.startedAt < SESSION_MS;
}
