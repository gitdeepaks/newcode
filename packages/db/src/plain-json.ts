/**
 * An escape in JSON text. Whole surrogate pairs come first, so that only half
 * of one is found by the second group, and `\\` is taken as one, so that text
 * that only looks like an escape stays.
 */
const ESCAPE =
  /\\(?:ud[89ab][0-9a-f]{2}\\ud[c-f][0-9a-f]{2}|(u0000|ud[89a-f][0-9a-f]{2})|[\s\S])/gi;

/**
 * A value as JSON, without the two things that Postgres refuses in it, and
 * some model providers too: the NUL, which `find -print0` prints, and half of
 * an emoji, which is left where text was cut. Both become U+FFFD.
 */
export function storableJson(value: unknown): string {
  return JSON.stringify(value).replace(ESCAPE, (found, broken?: string) =>
    broken === undefined ? found : "\\ufffd",
  );
}

/** Data that came as JSON, without what `storableJson` takes out. */
export function withStorableText<T>(data: T): T {
  return JSON.parse(storableJson(data));
}
