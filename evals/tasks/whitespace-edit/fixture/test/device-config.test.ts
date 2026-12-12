import { expect, test } from "bun:test";
import { describeConfig, withDefaults } from "../src/device-config";

test("describes the address and timeout", () => {
  expect(describeConfig(withDefaults({ host: "a", port: 1 }))).toStartWith(
    "a:1 (timeout",
  );
});
