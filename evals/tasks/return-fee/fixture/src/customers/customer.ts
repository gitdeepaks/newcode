export type Customer = {
  id: string;
  name: string;
  email: string;
  country: string;
};

export function greeting({ name }: Customer): string {
  return `Hello ${name.split(" ")[0] ?? name}`;
}
