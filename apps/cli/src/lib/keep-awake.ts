/**
 * Keeps a Mac from going to sleep by itself, which would break a turn's
 * connections, until the returned function is called. macOS ends it with this
 * process too (`-w`), so a crash leaves nothing behind. Closing the lid can
 * still put it to sleep. Does nothing on Linux, or if caffeinate is missing.
 */
export function keepAwake({
  platform = process.platform,
  caffeinate = "/usr/bin/caffeinate",
}: {
  platform?: NodeJS.Platform;
  caffeinate?: string;
} = {}): () => void {
  if (platform !== "darwin") {
    return () => {};
  }
  try {
    const awake = Bun.spawn([caffeinate, "-i", "-w", String(process.pid)], {
      stdio: ["ignore", "ignore", "ignore"],
    });
    // Quitting must not wait for it.
    awake.unref();
    return () => awake.kill();
  } catch {
    return () => {};
  }
}
