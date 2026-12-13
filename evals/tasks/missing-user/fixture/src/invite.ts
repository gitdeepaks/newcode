import { findUser } from "./users";

export type Invite = { to: string; subject: string };

export function invite(fromId: string, toId: string): Invite {
  const { name } = findUser(fromId);
  return { to: findUser(toId).email, subject: `${name} invited you` };
}
