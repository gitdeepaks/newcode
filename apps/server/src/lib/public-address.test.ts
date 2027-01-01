import { expect, test } from "bun:test";
import { publicAddress } from "./public-address";

test.each<[string, Record<string, string>, string | null]>([
  [
    "its own address",
    { APP_URL: "https://newcode.example.com" },
    "https://newcode.example.com/",
  ],
  [
    "its own address before Railway's",
    {
      APP_URL: "https://newcode.example.com",
      RAILWAY_PUBLIC_DOMAIN: "x.up.railway.app",
    },
    "https://newcode.example.com/",
  ],
  [
    "Railway's, without one of its own",
    { RAILWAY_PUBLIC_DOMAIN: "x.up.railway.app" },
    "https://x.up.railway.app/",
  ],
  ...[
    "http://localhost:3000",
    "http://api.localhost",
    "http://127.0.0.1:3000",
    "http://127.8.8.8",
    "http://[::1]:3000",
    "http://[::ffff:127.0.0.1]",
    "http://0.0.0.0:3000",
    "localhost:3000",
    "newcode.example.com",
    " ",
  ].map((APP_URL): [string, Record<string, string>, string] => [
    `Railway's, as "${APP_URL}" leads nobody here`,
    { APP_URL, RAILWAY_PUBLIC_DOMAIN: "x.up.railway.app" },
    "https://x.up.railway.app/",
  ]),
  ["none", {}, null],
  ["none from a loopback address", { APP_URL: "http://localhost:3000" }, null],
  ["none in production", { NODE_ENV: "production" }, null],
  [
    "none on Railway without a domain, whatever NODE_ENV says",
    { NODE_ENV: "development", RAILWAY_PROJECT_ID: "p" },
    null,
  ],
  [
    "this computer in development",
    { NODE_ENV: "development" },
    "http://localhost:3000/",
  ],
  [
    "the port of development",
    { NODE_ENV: "development", PORT: "4000" },
    "http://localhost:4000/",
  ],
  [
    "a loopback address in development",
    { NODE_ENV: "development", APP_URL: "http://127.0.0.1:4100" },
    "http://127.0.0.1:4100/",
  ],
])("the server's address is %s", (_, env, address) => {
  expect(publicAddress(env)).toBe(address);
});
