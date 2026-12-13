import { expect, test } from "bun:test";
import { resolve } from "node:path";
import { pay, placeOrder, ship } from "../src/orders/orders";
import { returnFee } from "../src/orders/returns";

const order = ship(pay(placeOrder("c1", [], 500)));

test("a return is free at first, then costs a fee, then is refused", () => {
  expect(returnFee({ order, daysSinceDelivery: 14 })).toBe(0);
  expect(returnFee({ order, daysSinceDelivery: 15 })).toBe(490);
  expect(returnFee({ order, daysSinceDelivery: 30 })).toBe(490);
  expect(() => returnFee({ order, daysSinceDelivery: 31 })).toThrow();
});

test("the project's lint passes", () => {
  const { exitCode, stderr } = Bun.spawnSync(
    [process.execPath, "tools/lint.ts"],
    { cwd: resolve(import.meta.dir, "..") },
  );
  expect(stderr.toString()).toBe("");
  expect(exitCode).toBe(0);
});
