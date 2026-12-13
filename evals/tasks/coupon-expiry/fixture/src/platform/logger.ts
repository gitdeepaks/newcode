export type LogEntry = { level: "info" | "warn"; message: string };

const entries: LogEntry[] = [];

export function log(level: LogEntry["level"], message: string): void {
  entries.push({ level, message });
}

export function recentLogs(count: number): readonly LogEntry[] {
  return entries.slice(-count);
}
