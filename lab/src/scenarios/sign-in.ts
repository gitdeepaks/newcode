import assert from "node:assert/strict";
import { chmod } from "node:fs/promises";
import { join } from "node:path";
import type { Scenario } from "../scenario";
import type { Terminal } from "../terminal";

const SIGNED_IN = "Signed in as tester@example.invalid";
const RAN_OUT = {
  accessToken: "oat_1.0",
  refreshToken: "renew_0",
  expiresAt: "2020-01-01T00:00:00.000Z",
};

/** The address to sign in on, as a user takes it out of the dialog. */
async function copyAddress(window: Terminal): Promise<string> {
  await window.waitFor("If none opened");
  await window.keys("C-y");
  await window.waitFor("Copied.");
  return window.clipboard();
}

/** Where a browser on another computer ends: it can't show that page. */
async function endOf(address: string): Promise<string> {
  const response = await fetch(address, {
    redirect: "manual",
    tls: { rejectUnauthorized: false },
  });
  return response.headers.get("location") ?? "";
}

export const signIn: Scenario[] = [
  {
    name: "signing in with the browser, and out again",
    async run(lab) {
      await lab.setLogin(null);
      const window = await lab.newcode();
      await window.waitFor("Signed out");
      await window.say("/login");
      // At once, not at the next look at the file.
      await window.waitFor(SIGNED_IN, 4);
      await window.waitUntilGone("Is the browser on another computer?");
      await window.say("/logout");
      await window.waitFor("Signed out", 4);
      assert.equal(await lab.exists("home/.config/newcode/auth.json"), false);
    },
  },
  {
    name: "signing out without a sign-in server still signs out here",
    async run(lab) {
      await lab.setLogin({ ...RAN_OUT, expiresAt: "2099-01-01T00:00:00.000Z" });
      const window = await lab.newcode();
      await window.waitFor("Signed in");
      await lab.signIn.stop();
      await window.say("/logout");
      const screen = await window.waitFor("Signed out on this computer");
      assert.match(screen, /The sign-in server/);
      assert.doesNotMatch(screen, /url|fetch|socket|token|credentials/i);
      assert.equal(await lab.exists("home/.config/newcode/auth.json"), false);
    },
  },
  {
    name: "without a browser: the address stays, and the one it ends on signs in",
    async run(lab) {
      await lab.setLogin(null);
      await lab.setBrowser("missing");
      const window = await lab.newcode({ width: 80, height: 24 });
      await window.say("/login");
      await window.waitFor("If none opened");
      await Bun.sleep(7_000);
      const address = await copyAddress(window);

      await window.paste("not an address");
      await window.keys("Enter");
      await window.waitFor("That isn't it");
      await window.keys("C-u");
      await window.paste(await endOf(address));
      await window.keys("Enter");
      await window.waitFor(SIGNED_IN);
      await window.say("hello");
      await window.waitFor("Echo: hello");
    },
  },
  {
    name: "a second /login starts over",
    async run(lab) {
      await lab.setLogin(null);
      await lab.setBrowser("missing");
      const window = await lab.newcode();
      await window.say("/login");
      const first = await copyAddress(window);
      await window.keys("Escape");
      await window.waitFor("Sign-in was cancelled");
      await window.say("/login");
      const second = await copyAddress(window);
      assert.notEqual(first, second);
      const page = await fetch(await endOf(second));
      assert.match(await page.text(), /Signed in/);
      await window.waitFor("You are signed in", 3);
      await window.waitFor(SIGNED_IN);
    },
  },
  ...((
    [
      ["deny", "Sign-in was cancelled"],
      ["error", "Lab says no"],
      ["token-fails", "Could not complete sign-in"],
      ["wrong-state", "Could not complete sign-in"],
    ] as const
  ).map(([mode, said]) => ({
    name: `a sign-in that ends with "${mode}" says so, and the next one works`,
    async run(lab) {
      await lab.setLogin(null);
      lab.signIn.set({ mode });
      const window = await lab.newcode();
      await window.say("/login");
      await window.waitFor(said);
      await window.waitFor("Signed out");
      lab.signIn.set({ mode: "ok" });
      await window.say("/login");
      await window.waitFor(SIGNED_IN);
    },
  })) satisfies Scenario[]),
  {
    name: "a message sent while an expired login is renewed waits for that",
    async run(lab) {
      lab.signIn.set({ renewalDelayMs: 1_500 });
      await lab.setLogin(RAN_OUT);
      const window = await lab.newcode();
      await window.say("early bird");
      await window.waitFor("Echo: early bird");
      assert.deepEqual(lab.signIn.renewals, [{ reused: false }]);
    },
  },
  {
    name: "two windows with an expired login renew it once",
    async run(lab) {
      lab.signIn.set({ renewalDelayMs: 1_000 });
      await lab.setLogin(RAN_OUT);
      const windows = await Promise.all([lab.newcode(), lab.newcode()]);
      for (const [n, window] of windows.entries()) {
        await window.say(`window ${n}`);
        await window.waitFor(`Echo: window ${n}`);
      }
      assert.deepEqual(lab.signIn.renewals, [{ reused: false }]);
    },
  },
  {
    name: "an expired login without a sign-in server is no sign-out",
    async run(lab) {
      lab.signIn.set({ mode: "token-fails" });
      await lab.setLogin(RAN_OUT);
      const window = await lab.newcode();
      await window.waitFor("Can't reach the sign-in server");
      await window.say("early bird");
      await window.waitFor("Could not start a chat session");
      await window.waitFor("the sign-in server");
      await window.waitFor("early bird");
      lab.signIn.set({ mode: "ok" });
      await window.waitFor(SIGNED_IN);
      await window.keys("Enter");
      await window.waitFor("Echo: early bird");
    },
  },
  {
    name: "a login that can't be saved is used, and that is said once",
    async run(lab) {
      await lab.setLogin(RAN_OUT);
      const folder = join(lab.home, ".config/newcode");
      await chmod(folder, 0o500);
      try {
        const window = await lab.newcode();
        await window.waitFor("Your login can't be saved");
        await window.waitFor(SIGNED_IN);
        await window.waitUntilGone("Your login can't be saved", 20);
        await window.say("hello");
        await window.waitFor("Echo: hello");
        assert.equal(lab.signIn.renewals.length, 1);
      } finally {
        // Or the lab can't clean up.
        await chmod(folder, 0o700);
      }
    },
  },
];
