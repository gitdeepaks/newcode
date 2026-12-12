/** One line per entry, each amount written by `format`. */
export function renderLines(
  entries: { cents: number; currency: string }[],
  format: (cents: number, currency: string) => string,
): string {
  return entries
    .map(({ cents, currency }) => `- ${format(cents, currency)}`)
    .join("\n");
}
