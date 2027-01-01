import { afterEach, beforeEach, expect, test } from "bun:test";
import {
  chmod,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  utimes,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type AuthSession, createAuth, LoginEndedError } from "./auth";

let dir: string;
let file: string;
let renewals: string[];
let unsaved: number;
/** What the sign-in server does with a renewal. */
let answer: (session: AuthSession) => Promise<AuthSession>;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "newcode-auth-"));
  file = join(dir, "config", "auth.json");
  renewals = [];
  unsaved = 0;
  answer = async (session) => {
    await Bun.sleep(30);
    return login(`${session.refreshToken}+`, 3_600);
  };
});
afterEach(async () => {
  await chmod(join(dir, "config"), 0o700).catch(() => {});
  await rm(dir, { recursive: true, force: true });
});

function login(name: string, lastsSeconds: number): AuthSession {
  return {
    accessToken: `access ${name}`,
    refreshToken: name,
    expiresAt: new Date(Date.now() + lastsSeconds * 1_000).toISOString(),
    user: { sub: "1", name: "Tester" },
  };
}

/** One window of newcode. */
function window() {
  return createAuth({
    file,
    renew(session) {
      renewals.push(session.refreshToken ?? "none");
      return answer(session);
    },
    onUnsaved: () => {
      unsaved += 1;
    },
  });
}

async function store(session: AuthSession) {
  await mkdir(join(dir, "config"), { recursive: true });
  await writeFile(file, JSON.stringify(session));
}
const stored = async (): Promise<AuthSession> =>
  JSON.parse(await readFile(file, "utf8"));

test("nobody is signed in without a login, or with one that can't be read", async () => {
  expect(await window().current()).toEqual({ status: "signed-out" });

  await store(login("a", 60));
  await writeFile(file, "{ not json");
  expect(await window().current()).toEqual({ status: "signed-out" });
});

test("a valid login is used as it is, and not written again", async () => {
  await store(login("a", 3_600));
  const before = await stat(file);
  const auth = window();

  for (let time = 0; time < 3; time += 1) {
    expect(await auth.current()).toMatchObject({
      status: "authenticated",
      session: { accessToken: "access a" },
    });
  }
  expect(renewals).toEqual([]);
  expect((await stat(file)).ino).toBe(before.ino);
  expect((await stat(file)).mtimeMs).toBe(before.mtimeMs);
});

test("all who ask while it is renewed wait for the same renewal", async () => {
  await store(login("a", -10));
  const auth = window();

  const results = await Promise.all([
    auth.current(),
    auth.current(),
    auth.current(),
  ]);
  for (const result of results) {
    expect(result).toMatchObject({
      status: "authenticated",
      session: { accessToken: "access a+" },
    });
  }
  expect(renewals).toEqual(["a"]);
  expect((await stored()).accessToken).toBe("access a+");
  expect((await stat(file)).mode & 0o777).toBe(0o600);
  expect(await readdir(join(dir, "config"))).toEqual(["auth.json"]);
});

test("two windows don't renew the same login twice", async () => {
  await store(login("a", -10));

  const results = await Promise.all([window().current(), window().current()]);

  expect(results.map(({ status }) => status)).toEqual([
    "authenticated",
    "authenticated",
  ]);
  expect(renewals).toEqual(["a"]);
});

test("a window that crashed while it renewed doesn't stop the others", async () => {
  await store(login("a", -10));
  const lock = `${file}.lock`;
  await writeFile(lock, "");
  const longAgo = new Date(Date.now() - 60_000);
  await utimes(lock, longAgo, longAgo);

  expect((await window().current()).status).toBe("authenticated");
  expect(await readdir(join(dir, "config"))).toEqual(["auth.json"]);
});

test("a login that has ended is signed out, and isn't tried again", async () => {
  await store(login("a", -10));
  answer = () => Promise.reject(new LoginEndedError());
  const auth = window();

  expect(await auth.current()).toEqual({ status: "signed-out" });
  expect(await auth.current()).toEqual({ status: "signed-out" });
  expect(renewals).toEqual(["a"]);

  // Signed in again, in another window.
  await store(login("b", 3_600));
  expect((await auth.current()).status).toBe("authenticated");
});

test("a sign-in server that can't be reached is no sign-out", async () => {
  await store(login("a", -10));
  answer = () => Promise.reject(new TypeError("fetch failed"));
  const auth = window();

  expect(await auth.current()).toMatchObject({ status: "unreachable" });
  expect((await stored()).refreshToken).toBe("a");

  answer = async () => login("b", 3_600);
  expect((await auth.current()).status).toBe("authenticated");
});

test("until it runs out, a login that can't be renewed is still used", async () => {
  await store(login("a", 30));
  answer = () => Promise.reject(new TypeError("fetch failed"));

  expect(await window().current()).toMatchObject({
    status: "authenticated",
    session: { accessToken: "access a" },
  });
});

test("a renewed login that can't be saved is used, and that is said once", async () => {
  await store(login("a", -10));
  await chmod(join(dir, "config"), 0o500);
  const auth = window();

  for (let time = 0; time < 3; time += 1) {
    expect(await auth.current()).toMatchObject({
      status: "authenticated",
      session: { accessToken: "access a+" },
    });
  }
  expect(renewals).toEqual(["a"]);
  expect(unsaved).toBe(1);

  auth.clear();
  expect(await auth.current()).toEqual({ status: "signed-out" });
});

test("signing out works for this window also when the file can't go", async () => {
  await store(login("a", 3_600));
  await chmod(join(dir, "config"), 0o500);
  const auth = window();

  auth.clear();
  expect(await auth.current()).toEqual({ status: "signed-out" });
  expect(auth.stored()).toBeNull();
});

test("who listens hears of a sign-in and a sign-out at once", async () => {
  const auth = window();
  let heard = 0;
  const stop = auth.subscribe(() => {
    heard += 1;
  });

  auth.set(login("a", 3_600));
  expect(heard).toBe(1);
  expect((await auth.current()).status).toBe("authenticated");
  auth.clear();
  expect(heard).toBe(2);
  expect(await auth.current()).toEqual({ status: "signed-out" });
  stop();
  auth.set(login("b", 3_600));
  expect(heard).toBe(2);
});
