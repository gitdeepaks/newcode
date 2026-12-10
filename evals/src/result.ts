/** An expected failure returned as a value instead of thrown. */
export type Result<T, E> = { ok: true; value: T } | { ok: false; error: E };

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
