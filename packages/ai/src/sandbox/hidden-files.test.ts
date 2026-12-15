import { expect, test } from "bun:test";
import { isHiddenFile } from "./hidden-files";

test.each([
  ".env",
  ".env.local",
  ".env.production",
  ".env.example.local",
  "apps/server/.env",
  "server.key",
  "certs/dev.pem",
  "id.p12",
  "store.pfx",
])("%s is hidden", (file) => {
  expect(isHiddenFile(file)).toBe(true);
});

test.each([
  ".env.example",
  ".env.sample",
  ".env.template",
  ".env.dist",
  ".env.local.example",
  "apps/server/.env.example",
  "env.ts",
  "src/.envrc.ts/index.ts",
  "keys.ts",
  "monkey.ts",
  "node_modules/pkg/cacert.pem",
  ".venv/lib/site-packages/certifi/cacert.pem",
  "docs/.env.md/readme",
])("%s is not", (file) => {
  expect(isHiddenFile(file)).toBe(false);
});
