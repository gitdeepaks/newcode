import { expect, test } from "bun:test";
import { chmod, mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

test("the browser and tmux are started, but not from the project", async () => {
  const base = await realpath(
    await mkdtemp(path.join(tmpdir(), "newcode-open-")),
  );
  try {
    const venv = path.join(base, "project", ".venv", "bin");
    const safe = path.join(base, "safe");
    const marks = path.join(base, "marks");
    for (const folder of [venv, safe, marks]) {
      await mkdir(folder, { recursive: true });
    }
    for (const [folder, whose] of [
      [venv, "project"],
      [safe, "user"],
    ] as const) {
      // `open` on macOS, `xdg-open` on Linux.
      for (const name of ["open", "xdg-open", "tmux"]) {
        const file = path.join(folder, name);
        await Bun.write(
          file,
          `#!/bin/sh\necho "$@" > "${marks}/${whose}-${name}"\n`,
        );
        await chmod(file, 0o755);
      }
    }
    // A process of its own: which folders commands can write to stays known.
    const script = path.join(base, "script.ts");
    await Bun.write(
      script,
      `
        import { createSandbox } from ${JSON.stringify(Bun.resolveSync("newcode-ai/client", import.meta.dir))};
        import { copyText } from ${JSON.stringify(path.join(import.meta.dir, "clipboard.ts"))};
        import { openInBrowser } from ${JSON.stringify(path.join(import.meta.dir, "open-in-browser.ts"))};
        createSandbox({
          workspace: ${JSON.stringify(path.join(base, "project"))},
          enabled: false,
          cacheDir: ${JSON.stringify(path.join(base, "cache"))},
          tempDirs: [],
        });
        await openInBrowser("http://127.0.0.1/x");
        await copyText({ copyToClipboardOSC52: () => false }, "text");
      `,
    );
    const ran = Bun.spawnSync([process.execPath, script], {
      env: {
        HOME: base,
        TMUX: "stand-in",
        PATH: `${venv}:${safe}:/usr/bin:/bin`,
      },
    });
    expect(ran.stderr.toString()).toBe("");

    const opener = process.platform === "darwin" ? "open" : "xdg-open";
    const started = Bun.file(path.join(marks, `user-${opener}`));
    for (let wait = 0; wait < 100 && !(await started.exists()); wait += 1) {
      await Bun.sleep(20);
    }
    expect(
      (await Array.fromAsync(new Bun.Glob("*").scan(marks))).sort(),
    ).toEqual([`user-${opener}`, "user-tmux"].sort());
    expect(await started.text()).toBe("http://127.0.0.1/x\n");
  } finally {
    await rm(base, { recursive: true, force: true });
  }
});
