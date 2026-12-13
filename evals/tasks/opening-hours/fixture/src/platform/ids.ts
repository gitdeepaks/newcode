let last = 0;

export function newId(prefix: string): string {
  last += 1;
  return `${prefix}_${last}`;
}
