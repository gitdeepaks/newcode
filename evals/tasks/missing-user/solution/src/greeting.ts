import { findUser } from "./users";

export function greeting(id: string): string {
  const user = findUser(id);
  if (user === undefined) {
    throw new Error(`No user ${id}`);
  }
  return `Hello, ${user.name}!`;
}
