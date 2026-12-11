import { expect, test } from "bun:test";
import { INIT_MODE } from "./init-prompt";
import { getModeConfig } from "./modes";

test("/init runs in a mode that can write AGENTS.md", () => {
  expect(getModeConfig(INIT_MODE).allowedTools).toEqual(
    expect.arrayContaining(["read_file", "glob", "write_file", "edit_file"]),
  );
});
