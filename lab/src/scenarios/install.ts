import assert from "node:assert/strict";
import { cp, readdir } from "node:fs/promises";
import { join } from "node:path";
import { LAB_VERSION } from "../package";
import type { Scenario } from "../scenario";

const VERSION = '"$HOME/.local/bin/newcode" --version';

export const install: Scenario[] = [
  {
    name: "a release installs over an older one, starts, and keeps the login",
    async run(lab) {
      await lab.write("home/.newcode/dist/index.js", "the older one\n");
      const login = await lab.read("home/.config/newcode/auth.json");
      const { said, exitCode } = await lab.install();
      assert.equal(exitCode, 0, said);
      assert.equal((await lab.sh(VERSION)).trim(), `newcode ${LAB_VERSION}`);
      await lab.newcode();
      assert.equal(await lab.read("home/.config/newcode/auth.json"), login);
      const left = await readdir(lab.home);
      assert.ok(!left.some((name) => name.includes("install")), left.join());
    },
  },
  {
    name: "a download that isn't what was published leaves the old one as it is",
    async run(lab) {
      await lab.write("home/.newcode/package.json", { name: "mine" });
      const bad = join(lab.dir, "bad-release");
      await cp(lab.releaseFiles, bad, { recursive: true });
      await lab.sh(`for f in "${bad}"/*.tar.gz; do echo more >> "$f"; done`);
      const { said, exitCode } = await lab.install({ LAB_RELEASE: bad });
      assert.equal(exitCode, 1, said);
      assert.match(said, /isn't the file that was published/);
      assert.match(await lab.read("home/.newcode/package.json"), /mine/);
    },
  },
];
