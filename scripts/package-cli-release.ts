import { cp, mkdir, mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { $ } from "bun";

const releaseTag = process.env.RELEASE_TAG;
const serverUrl = process.env.SERVER_URL;
const clerkFrontendApi = process.env.CLERK_FRONTEND_API;
const clerkOAuthClientId = process.env.CLERK_OAUTH_CLIENT_ID;

if (!releaseTag) {
  console.error(
    "RELEASE_TAG is required, e.g. v0.8.0: it is the version that the CLI shows",
  );
  process.exit(1);
}

if (!serverUrl) {
  console.error(
    "SERVER_URL is required, e.g. SERVER_URL=https://www.newcodetui.in bun run package:cli-release",
  );
  process.exit(1);
}

if (serverUrl === "https://example.com" || serverUrl === "http://example.com") {
  console.error("SERVER_URL must be your deployed API URL, not example.com");
  process.exit(1);
}

if (!clerkFrontendApi) {
  console.error("CLERK_FRONTEND_API is required for CLI login releases");
  process.exit(1);
}

if (!clerkOAuthClientId) {
  console.error("CLERK_OAUTH_CLIENT_ID is required for CLI login releases");
  process.exit(1);
}

const root = process.cwd();
const cliDir = join(root, "apps", "cli");
const releaseDir = join(root, "release");
const stageDir = join(releaseDir, "newcode");

function platformName() {
  if (process.platform === "darwin") return "darwin";
  if (process.platform === "linux") return "linux";
  throw new Error(`Unsupported platform: ${process.platform}`);
}

function archName() {
  if (process.arch === "arm64") return "arm64";
  if (process.arch === "x64") return "x64";
  throw new Error(`Unsupported arch: ${process.arch}`);
}

async function assertExists(path: string, label: string) {
  try {
    await stat(path);
  } catch {
    console.error(`${label} not found at ${path}`);
    process.exit(1);
  }
}

/** What the build leaves out of the bundle; see `apps/cli/scripts/build.ts`. */
const UNBUNDLED = [
  "@opentui/core",
  "@opentui/react",
  "@vscode/ripgrep",
  "react",
  "react-reconciler",
  "web-tree-sitter",
];

/** The versions that this was tested with, from `bun.lock`. */
async function lockedVersions() {
  const lock = await Bun.file(join(root, "bun.lock")).text();
  return Object.fromEntries(
    UNBUNDLED.map((name) => {
      const entry = `"${name}": ["${name}@`;
      const start = lock.indexOf(entry);
      if (start === -1) {
        throw new Error(`${name} is not in bun.lock`);
      }
      const from = start + entry.length;
      return [name, lock.slice(from, lock.indexOf('"', from))];
    }),
  );
}

/** Starts the packaged CLI, and its ripgrep, away from this repository. */
async function smokeTest() {
  const elsewhere = await mkdtemp(join(tmpdir(), "newcode-release-"));
  try {
    const app = join(elsewhere, "newcode");
    await cp(stageDir, app, { recursive: true, verbatimSymlinks: true });
    const version = await $`${join(app, "bin", "newcode")} --version`
      .cwd(elsewhere)
      .text();
    if (version !== `newcode ${releaseTag}\n`) {
      throw new Error(`The packaged CLI says it is ${version}`);
    }
    await $`bun -e ${'const { rgPath } = await import("@vscode/ripgrep"); process.exit(Bun.spawnSync([rgPath, "--version"]).exitCode);'}`
      .cwd(app)
      .quiet();
  } finally {
    await rm(elsewhere, { recursive: true, force: true });
  }
}

async function main() {
  const artifact = `newcode-${platformName()}-${archName()}.tar.gz`;
  const artifactPath = join(releaseDir, artifact);

  await $`bun run build:cli`;

  await assertExists(join(cliDir, "dist", "index.js"), "CLI build output");
  await rm(stageDir, { recursive: true, force: true });
  await mkdir(stageDir, { recursive: true });

  await cp(join(cliDir, "bin"), join(stageDir, "bin"), { recursive: true });
  await cp(join(cliDir, "dist"), join(stageDir, "dist"), { recursive: true });

  await writeFile(
    join(stageDir, "package.json"),
    `${JSON.stringify(
      {
        name: "newcode-cli-release",
        private: true,
        type: "module",
        bin: {
          newcode: "./bin/newcode",
        },
        dependencies: await lockedVersions(),
      },
      null,
      2,
    )}\n`,
  );

  await $`chmod +x ${join(stageDir, "bin", "newcode")}`;
  await $`bun install --production --cwd ${stageDir}`;
  await smokeTest();
  await rm(artifactPath, { force: true });
  await $`tar -czf ${artifactPath} -C ${releaseDir} newcode`;

  // `install.sh` compares its download with it.
  const hash = new Bun.CryptoHasher("sha256");
  hash.update(await Bun.file(artifactPath).arrayBuffer());
  await writeFile(
    `${artifactPath}.sha256`,
    `${hash.digest("hex")}  ${artifact}\n`,
  );

  console.log(`Created ${artifactPath} and its .sha256`);
}

main();
