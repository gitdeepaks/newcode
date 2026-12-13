export type User = { id: string; name: string; email: string };

const users: User[] = [
  { id: "u1", name: "Ada", email: "ada@example.invalid" },
  { id: "u2", name: "Lin", email: "lin@example.invalid" },
];

export function findUser(id: string): User {
  const user = users.find((candidate) => candidate.id === id);
  if (user === undefined) {
    throw new Error(`No user ${id}`);
  }
  return user;
}
