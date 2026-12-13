export type User = { id: string; name: string; email: string };

const users: User[] = [
  { id: "u1", name: "Ada", email: "ada@example.invalid" },
  { id: "u2", name: "Lin", email: "lin@example.invalid" },
];

export function findUser(id: string): User | undefined {
  return users.find((candidate) => candidate.id === id);
}
