import {
  chmod,
  cp,
  mkdir,
  readFile,
  rename,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { withoutGitEnv } from "@newcode/shared";

/**
 * Addresses that a release has built in. The lab builds one release for all
 * scenarios, and puts each one's own ports in the place of these.
 */
const PORTS = { server: 65_101, signIn: 65_102, callback: 65_103 };
export type Ports = typeof PORTS;

/** The version of the lab's own build. */
export const LAB_VERSION = "v99.0.0";

/**
 * Builds the CLI of a checkout as a release does, once, and gives the folder
 * that its archive would be unpacked to.
 */
export async function packageCli(
  checkout: string,
  into: string,
): Promise<string> {
  const proc = Bun.spawn(
    ["bun", "--no-env-file", "run", "package:cli-release"],
    {
      cwd: checkout,
      env: {
        ...withoutGitEnv(),
        RELEASE_TAG: LAB_VERSION,
        SERVER_URL: `http://127.0.0.1:${PORTS.server}`,
        CLERK_FRONTEND_API: `https://localhost:${PORTS.signIn}`,
        CLERK_OAUTH_CLIENT_ID: "lab_client",
        CLERK_OAUTH_REDIRECT_URI: `http://127.0.0.1:${PORTS.callback}/oauth/callback`,
      },
      stdout: "pipe",
      stderr: "pipe",
    },
  );
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  if (exitCode !== 0) {
    throw new Error(`The release can't be built:\n${stdout}${stderr}`);
  }
  const app = join(into, "newcode");
  await cp(join(checkout, "release", "newcode"), app, {
    recursive: true,
    verbatimSymlinks: true,
  });
  return app;
}

/** Installs it for one scenario, with that scenario's ports. */
export async function installCli(
  app: string,
  home: string,
  ports: Ports,
): Promise<string> {
  const installed = join(home, ".newcode");
  await mkdir(installed, { recursive: true });
  await cp(app, installed, { recursive: true, verbatimSymlinks: true });
  const bundle = join(installed, "dist", "index.js");
  let code = await readFile(bundle, "utf8");
  for (const name of ["server", "signIn", "callback"] as const) {
    code = code.replaceAll(`:${PORTS[name]}`, `:${ports[name]}`);
  }
  await writeFile(`${bundle}.new`, code);
  await rename(`${bundle}.new`, bundle);
  const program = join(installed, "bin", "newcode");
  await chmod(program, 0o755);
  return program;
}
