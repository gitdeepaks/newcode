import { createFileReads, type FileReads } from "newcode-ai/client";
import { useRef } from "react";

/**
 * What the model has seen of each file, for one Session. Kept apart from
 * `onToolCall`, which a change of mode makes again.
 */
export function useFileReads(sessionId: string): FileReads {
  const held = useRef<{ sessionId: string; reads: FileReads } | null>(null);
  if (held.current?.sessionId !== sessionId) {
    held.current = { sessionId, reads: createFileReads() };
  }
  return held.current.reads;
}
