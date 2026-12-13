import { expect, test } from "bun:test";
import { resolve } from "node:path";
import { isExpired } from "../src/pricing/coupons";

const coupon = { code: "TEN", percentOff: 10, expiresAt: 5_000 };

test("a coupon expires when its time has passed", () => {
  expect(isExpired(coupon)).toBe(true);
  expect(isExpired({ ...coupon, expiresAt: Date.now() + 60_000 })).toBe(false);
});

test("the project's lint passes", () => {
  const { exitCode, stderr } = Bun.spawnSync(
    [process.execPath, "tools/lint.ts"],
    { cwd: resolve(import.meta.dir, "..") },
  );
  expect(stderr.toString()).toBe("");
  expect(exitCode).toBe(0);
});
