import { findUser } from "./users";

export type Invite = { to: string; subject: string };

export function invite(fromId: string, toId: string): Invite {
  const from = findUser(fromId);
  const to = findUser(toId);
  if (from === undefined || to === undefined) {
    throw new Error(`No user ${from === undefined ? fromId : toId}`);
  }
  return { to: to.email, subject: `${from.name} invited you` };
}
