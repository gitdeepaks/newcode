/**
 * The names in a message that can be an agent's, as in "ask @reviewer". Not
 * those in a path or an address: `@src/a.ts`, `@reviewer.md`, `me@example`.
 */
export function mentionedNames(text: string): string[] {
  const names = text.matchAll(
    /(?<![\w.@/-])@([a-z][a-z0-9-]*)(?![\w/-]|\.\w)/g,
  );
  return [...new Set([...names].flatMap(([, name]) => name ?? []))];
}
