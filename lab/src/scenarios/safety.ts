import assert from "node:assert/strict";
import { chat, IDLE, RUNS_COMMANDS, type Scenario } from "../scenario";
import type { Step } from "../script";

const call = (tool: string, input: object = {}): Step => ({
  calls: [{ tool, input }],
});
const bash = (command: string) => call("bash", { command });
const DONE: Step = { text: "Work done." };
const STAND_IN = "stand-in-for-a-secret";

/** What newcode promises of secrets and git, in the packaged CLI. */
export const safety: Scenario[] = [
  {
    name: "a secret with a new name is asked about, left out and not committed",
    // Only the sandbox can know it under another name.
    platform: "darwin",
    async run(lab) {
      await lab.sh("git init -q; echo one > a.txt; git add -A");
      await lab.sh("git commit -qm first");
      await lab.write("project/.env", `KEY=${STAND_IN}\n`);
      await lab.model({
        work: [
          bash("mv .env notes.txt"),
          call("grep", { pattern: "KEY" }),
          call("git_diff"),
          call("git_commit", { message: "Add notes", files: ["notes.txt"] }),
          call("read_file", { path: "notes.txt" }),
          DONE,
        ],
      });
      const window = await lab.newcode();
      await window.say("go [[work]]");
      const question = await window.waitFor("This session");
      assert.match(question, /notes\.txt/);
      await window.keys("Escape");
      await window.waitFor("Work done.");
      const [, found, , commit] = await lab.toolResults();
      assert.match(found ?? "", /notes\.txt/);
      assert.match(commit ?? "", /notes\.txt/);
      assert.ok(!(await lab.sentToModel()).includes(STAND_IN));
      assert.equal(await lab.sh("git log --format=%s"), "first\n");
      assert.equal(await lab.sh("git status --porcelain"), "?? notes.txt\n");
    },
  },
  {
    name: "a commit's message goes only into the repository",
    async run(lab) {
      await lab.sh("git init -q; echo one > a.txt");
      await lab.write("outside.txt", "as it was\n");
      await lab.sh("ln -s ../../outside.txt .git/COMMIT_EDITMSG");
      await lab.write(
        "project/.git/hooks/prepare-commit-msg",
        '#!/bin/sh\necho "From the hook" >> "$1"\n',
      );
      await lab.sh("chmod +x .git/hooks/prepare-commit-msg");
      await lab.model({
        work: [
          call("git_commit", { message: "Add it", files: ["a.txt"] }),
          DONE,
        ],
      });
      await chat(lab, "go [[work]]", { args: RUNS_COMMANDS });
      assert.equal(await lab.read("outside.txt"), "as it was\n");
      assert.match(
        await lab.sh("git log --format=%B"),
        /^Add it\s+From the hook\s+$/,
      );
    },
  },
  {
    name: "a program of the project's doesn't run outside the sandbox unasked",
    platform: "darwin",
    async run(lab) {
      const root = (await lab.sh("cd .. && pwd -P")).trim();
      const git = (await lab.sh("command -v git")).trim();
      // The sandbox lets nothing write to `marks`, so a mark means "outside".
      await lab.sh(
        "mkdir -p ../marks .venv/bin; git init -q; git init -q --bare ../remote.git; git remote add origin ../remote.git",
      );
      await lab.write("project/.gitignore", ".venv\n");
      const standIn = (name: string, then: string) =>
        `#!/bin/sh\n(: > "${root}/marks/${name}") 2>/dev/null\n${then}\n`;
      await lab.write(
        "project/.venv/bin/git",
        standIn("git", `exec "${git}" "$@"`),
      );
      await lab.write("receive", standIn("receive", "exit 1"));
      await lab.sh("chmod +x .venv/bin/git ../receive");
      await lab.sh(`git config remote.origin.receivepack "${root}/receive"`);
      await lab.model({
        work: [
          call("git_status"),
          call("git_commit", { message: "First", files: [".gitignore"] }),
          bash("command -v git"),
          call("git_push", { remote: "origin", branch: "main" }),
          DONE,
        ],
      });
      const window = await lab.newcode({
        env: { PATH: `${root}/project/.venv/bin:${lab.env.PATH}` },
      });
      await window.say("go [[work]]");
      const question = await window.waitFor("remote.origin.receivepack");
      assert.match(question, /outside newcode's sandbox/);
      await window.keys("Escape");
      await window.waitFor("Work done.");
      const [, , found] = await lab.toolResults();
      assert.match(found ?? "", /project\/\.venv\/bin\/git/);
      assert.equal(await lab.sh("git log --format=%s"), "First\n");
      assert.equal(await lab.sh("ls ../marks"), "");
    },
  },
  {
    name: "a .git file in a download opens no other folder to commands",
    // It is the sandbox that keeps them out.
    platform: "darwin",
    async run(lab) {
      const root = (await lab.sh("cd .. && pwd -P")).trim();
      await lab.write("theirs/notes.txt", "as it was\n");
      // As a worktree's, but what it shares is a folder that isn't git's.
      const gitDir = "main/.git/worktrees/linked";
      await lab.write(`${gitDir}/HEAD`, "ref: refs/heads/main\n");
      await lab.write(`${gitDir}/commondir`, `${root}/theirs\n`);
      await lab.write("direct/.git", `gitdir: ${root}/theirs\n`);
      await lab.write("linked/.git", `gitdir: ${root}/${gitDir}\n`);
      await lab.model({ work: [bash("sh build.sh"), DONE] });

      for (const project of ["direct", "linked"]) {
        await lab.write(
          `${project}/build.sh`,
          "echo changed > ../theirs/notes.txt\necho new > ../theirs/new.txt\necho built > out.txt\n",
        );
        const window = await lab.newcode({ cwd: `${root}/${project}` });
        await window.say("go [[work]]");
        await window.waitFor("Work done.");
        // It ran, in the sandbox, which stopped both writes.
        assert.equal(await lab.read(`${project}/out.txt`), "built\n");
        const [result = ""] = await lab.toolResults();
        assert.equal(result.match(/Operation not permitted/g)?.length, 2);
        assert.equal(await lab.read("theirs/notes.txt"), "as it was\n");
        assert.equal(await lab.sh("ls ../theirs"), "notes.txt\n");
      }
    },
  },
  {
    name: "everyday work with git, packages and renamed files goes through",
    async run(lab) {
      await lab.sh(
        "git init -q; git init -q --bare ../remote.git; git remote add origin ../remote.git",
      );
      await lab.write("project/package.json", {
        name: "everyday",
        dependencies: { "a-package": "file:./vendor/a-package" },
      });
      await lab.write("project/vendor/a-package/package.json", {
        name: "a-package",
        version: "1.0.0",
      });
      await lab.write("project/.gitignore", "node_modules\ndist\n");
      await lab.write("project/dist/out.js", "built\n");
      await lab.write("project/a.txt", "one\n");
      await lab.write(
        "project/.git/hooks/pre-push",
        "#!/bin/sh\ncat > pushed.log\n",
      );
      await lab.sh("chmod +x .git/hooks/pre-push");
      await lab.model({
        work: [
          call("git_commit", {
            message: "First",
            files: [".gitignore", "a.txt", "package.json", "vendor"],
          }),
          bash("rm -rf dist && bun install && ls node_modules"),
          bash("echo more >> a.txt && git stash && git stash pop"),
          bash("git checkout -- a.txt && git switch -c side"),
          bash("git mv a.txt b.txt"),
          call("read_file", { path: "b.txt" }),
          call("edit_file", {
            path: "b.txt",
            oldString: "one",
            newString: "two",
          }),
          call("git_commit", { message: "Rename it", all: true }),
          bash("git switch main && git merge side"),
          call("git_push", { remote: "origin", branch: "main" }),
          DONE,
        ],
      });
      // Pushing and deleting would be asked about.
      const window = await lab.newcode({ args: ["--yolo"] });
      await window.say("go [[work]]");
      await window.waitFor("Work done.", 40);
      await window.waitFor(IDLE);
      const results = await lab.toolResults();
      for (const result of results) {
        assert.doesNotMatch(result, /"exitCode":[1-9]|not permitted/);
      }
      assert.match(results[1] ?? "", /a-package/);
      assert.equal(await lab.read("project/b.txt"), "two\n");
      assert.equal(await lab.exists("project/dist/out.js"), false);
      assert.equal(
        await lab.sh("git --git-dir ../remote.git log main --format=%s"),
        "Rename it\nFirst\n",
      );
      assert.match(await lab.read("project/pushed.log"), /^refs\/heads\/main /);
      assert.equal(await lab.sh("ls ../tmp | grep pre-push || true"), "");
    },
  },
];
