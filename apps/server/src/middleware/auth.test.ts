import { afterEach, beforeEach, expect, test } from "bun:test";
import { Hono } from "hono";
import { z } from "zod";
import { authMiddleware } from "./auth";

const realFetch = globalThis.fetch;
const realEnv = { ...process.env };
/** What Clerk answers. */
let answer: (token: string) => Response;

const KNOWN = {
  object: "clerk_idp_oauth_access_token",
  id: "oat_known",
  client_id: "client",
  type: "oauth_token",
  subject: "user_asha",
  scopes: ["profile"],
  revoked: false,
  revocation_reason: null,
  expired: false,
  expiration: null,
  created_at: 0,
  updated_at: 0,
};

beforeEach(() => {
  process.env.CLERK_SECRET_KEY = "sk_test_made_up";
  process.env.CLERK_PUBLISHABLE_KEY = `pk_test_${btoa("clerk.example.invalid$")}`;
  answer = (token) =>
    token === KNOWN.id
      ? Response.json(KNOWN, {
          headers: { "content-type": "application/json" },
        })
      : clerkError(404);
  globalThis.fetch = Object.assign(
    async (...[input, init]: Parameters<typeof fetch>) => {
      const request =
        input instanceof Request
          ? new Request(input, init)
          : new Request(input.toString(), init);
      // The keys that session tokens are signed with.
      if (request.method === "GET") {
        return Response.json({ keys: [] });
      }
      const body = z
        .object({ access_token: z.string() })
        .parse(await request.json());
      return answer(body.access_token);
    },
    { preconnect: realFetch.preconnect },
  );
});

afterEach(() => {
  globalThis.fetch = realFetch;
  for (const name of ["CLERK_SECRET_KEY", "CLERK_PUBLISHABLE_KEY"]) {
    if (realEnv[name] === undefined) {
      delete process.env[name];
    } else {
      process.env[name] = realEnv[name];
    }
  }
});

const clerkError = (status: number) =>
  Response.json(
    { errors: [{ code: "lab", message: "made up" }] },
    { status, headers: { "content-type": "application/json" } },
  );

async function ask(authorization?: string) {
  let reached = false;
  const app = new Hono().use(authMiddleware).get("/", (c) => {
    reached = true;
    return c.text(c.get("userId"));
  });
  const response = await app.request("http://localhost/", {
    headers: authorization === undefined ? {} : { authorization },
  });
  return { status: response.status, body: await response.text(), reached };
}

test("a token that Clerk knows lets its user in", async () => {
  expect(await ask("Bearer oat_known")).toEqual({
    status: 200,
    body: "user_asha",
    reached: true,
  });
});

test.each([
  ["no header", undefined],
  ["an empty one", "Bearer "],
  ["a token that Clerk doesn't know", "Bearer oat_unknown"],
  ["another kind of token", "Bearer ak_known"],
  ["a token that isn't one", "Bearer null"],
  ["a user's id", "Bearer user_asha"],
  ["a session token that anyone could make", `Bearer ${forgedSession()}`],
])("%s: 401, and no route is reached", async (_, authorization) => {
  const { status, reached } = await ask(authorization);
  expect(status).toBe(401);
  expect(reached).toBe(false);
});

test.each([
  ["answers 500", () => clerkError(500)],
  ["answers 429", () => clerkError(429)],
  [
    "can't be reached",
    () => {
      throw new TypeError("fetch failed");
    },
  ],
])(
  "Clerk %s: nobody gets in, and nobody is called signed out",
  async (_, broken) => {
    answer = broken;
    const { status, body, reached } = await ask("Bearer oat_known");
    expect(reached).toBe(false);
    expect(status).toBe(503);
    expect(JSON.parse(body)).toEqual({
      error: "Sign-in unavailable",
      message:
        "The sign-in service doesn't answer right now. Try again in a moment.",
    });
  },
);

test.each(["CLERK_SECRET_KEY", "CLERK_PUBLISHABLE_KEY"])(
  "without %s nobody gets in",
  async (name) => {
    delete process.env[name];
    const { status, reached } = await ask("Bearer oat_known");
    expect(status).toBe(500);
    expect(reached).toBe(false);
  },
);

/** A signed-in user's token by its looks, with a signature of nobody's. */
function forgedSession(): string {
  const part = (value: object) =>
    Buffer.from(JSON.stringify(value)).toString("base64url");
  const now = Math.floor(Date.now() / 1_000);
  return [
    part({ alg: "RS256", typ: "JWT", kid: "ins_made_up" }),
    part({
      sub: "user_asha",
      sid: "sess_made_up",
      iss: "https://clerk.example.invalid",
      iat: now - 5,
      nbf: now - 5,
      exp: now + 600,
    }),
    Buffer.from("no signature").toString("base64url"),
  ].join(".");
}
