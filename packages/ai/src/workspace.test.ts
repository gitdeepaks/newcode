import { describe, expect, test } from "bun:test";
import { resolveWithinWorkspace } from "./workspace";

const ROOT = "/home/dev/repo";

describe("resolveWithinWorkspace", () => {
  test("resolves a relative path inside the workspace to an absolute path", () => {
    expect(resolveWithinWorkspace(ROOT, "src/index.ts")).toBe(
      "/home/dev/repo/src/index.ts",
    );
  });

  test("resolves '.' to the workspace root itself", () => {
    expect(resolveWithinWorkspace(ROOT, ".")).toBe("/home/dev/repo");
  });

  test("accepts an absolute path that is inside the workspace", () => {
    expect(resolveWithinWorkspace(ROOT, "/home/dev/repo/a/b.txt")).toBe(
      "/home/dev/repo/a/b.txt",
    );
  });

  test("normalizes '..' segments that stay inside the workspace", () => {
    expect(resolveWithinWorkspace(ROOT, "src/../README.md")).toBe(
      "/home/dev/repo/README.md",
    );
  });

  test("rejects a '..' escape to the parent directory", () => {
    expect(() => resolveWithinWorkspace(ROOT, "../secrets.txt")).toThrow(
      "Path escapes workspace: ../secrets.txt",
    );
  });

  test("rejects a nested '..' escape", () => {
    expect(() => resolveWithinWorkspace(ROOT, "src/../../other/file")).toThrow(
      "Path escapes workspace",
    );
  });

  test("rejects a sibling directory that shares the workspace name as a prefix", () => {
    expect(() =>
      resolveWithinWorkspace(ROOT, "/home/dev/repo-evil/payload.sh"),
    ).toThrow("Path escapes workspace");
  });

  test("rejects an absolute path outside the workspace", () => {
    expect(() => resolveWithinWorkspace(ROOT, "/etc/passwd")).toThrow(
      "Path escapes workspace",
    );
  });
});
