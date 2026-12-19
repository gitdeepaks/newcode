import { closeSync, mkdtempSync, openSync, writeSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

type Stream = "stdout" | "stderr";

/** What the agent gets of each stream: this much of its start and its end. */
const PART_BYTES = 32 * 1024;
/** A command can print without end, and the disk isn't that big. */
const MAX_FILE_BYTES = 100 * 1024 * 1024;

/**
 * Collects what a command prints. Of a long stream it keeps the start and the
 * end, where a failing test run says why, and everything goes to a file in a
 * private temporary folder, which the agent's commands can read.
 */
export function collectOutput() {
  const parts = { stdout: startAndEnd(), stderr: startAndEnd() };
  /** All of it, in the order it came, until it is too long and has a file. */
  let chunks: Uint8Array[] = [];
  let file: { path: string; descriptor: number } | null = null;
  let fileBytes = 0;
  let hasFailed = false;

  function saveChunks() {
    try {
      if (file === null) {
        const dir = mkdtempSync(path.join(tmpdir(), "newcode-output-"));
        const name = path.join(dir, "output.txt");
        file = { path: name, descriptor: openSync(name, "wx", 0o600) };
      }
      for (const chunk of chunks) {
        if (fileBytes < MAX_FILE_BYTES) {
          writeSync(file.descriptor, chunk);
        }
        fileBytes += chunk.byteLength;
      }
    } catch {
      // A full disk, say. The agent still gets the start and the end.
      hasFailed = true;
    }
    chunks = [];
  }

  function describeFile(): string {
    if (file === null || hasFailed) {
      return "";
    }
    const what =
      fileBytes > MAX_FILE_BYTES ? "The first 100 MB of it" : "All output";
    return ` ${what} is in ${file.path}: read it in bash, with grep or tail.`;
  }

  return {
    add(chunk: Uint8Array, stream: Stream) {
      parts[stream].add(chunk);
      if (hasFailed) {
        return;
      }
      chunks.push(chunk);
      if (file !== null || parts[stream].leftOut() > 0) {
        saveChunks();
      }
    },
    text: (stream: Stream) =>
      parts[stream].text(
        (bytes) =>
          `\n\n[newcode: ${bytes} bytes left out here.${describeFile()}]\n\n`,
      ),
    isCut: () => parts.stdout.leftOut() > 0 || parts.stderr.leftOut() > 0,
    close() {
      if (file !== null) {
        closeSync(file.descriptor);
      }
    },
  };
}

function startAndEnd() {
  const start: Uint8Array[] = [];
  let startBytes = 0;
  let end = Buffer.alloc(0);
  let leftOut = 0;

  return {
    add(chunk: Uint8Array) {
      const toStart = chunk.slice(0, PART_BYTES - startBytes);
      if (toStart.byteLength > 0) {
        start.push(toStart);
        startBytes += toStart.byteLength;
      }
      const rest = Buffer.concat([end, chunk.subarray(toStart.byteLength)]);
      end = rest.subarray(-PART_BYTES);
      leftOut += rest.byteLength - end.byteLength;
    },
    leftOut: () => leftOut,
    text(describeGap: (bytes: number) => string): string {
      // Together when nothing is missing: a character can span the two.
      return leftOut === 0
        ? Buffer.concat([...start, end]).toString("utf8")
        : `${Buffer.concat(start).toString("utf8")}${describeGap(leftOut)}${end.toString("utf8")}`;
    },
  };
}
