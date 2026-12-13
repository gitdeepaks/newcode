import { expect, test } from "bun:test";
import { withoutGitEnv } from "./git-env";

test("drops every git variable and nothing else", () => {
  expect(
    withoutGitEnv({
      GIT_DIR: "/repo/.git",
      GIT_INDEX_FILE: "/repo/.git/index.lock",
      GIT_WORK_TREE: "/repo",
      GIT_AUTHOR_DATE: "now",
      PATH: "/bin",
      NOT_GIT_DIR: "kept",
    }),
  ).toEqual({ PATH: "/bin", NOT_GIT_DIR: "kept" });
});
