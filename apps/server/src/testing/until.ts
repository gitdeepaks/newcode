/**
 * Waits until something that goes on in the background has happened, however
 * busy the computer is. Gives up quietly: the test's own `expect` then says
 * what is missing.
 */
export async function until(
  isDone: () => boolean | Promise<boolean>,
  timeoutMs = 5_000,
): Promise<void> {
  const deadline = performance.now() + timeoutMs;
  while (!(await isDone()) && performance.now() < deadline) {
    await Bun.sleep(10);
  }
}
