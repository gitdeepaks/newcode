let fixed: number | null = null;

/** The current time in milliseconds. */
export function now(): number {
  return fixed ?? Date.now();
}

/** Stops the clock at a time; null lets it run again. */
export function setNow(time: number | null): void {
  fixed = time;
}
