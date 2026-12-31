import { startTestDatabase } from "@newcode/db/testing";
import { createFakePolar } from "@newcode/server/testing/fake-polar";
import { Hono } from "hono";
import { z } from "zod";
import {
  type Control,
  controlSchema,
  type LabState,
  type Scripts,
  type TakenFault,
} from "./script";
import { planReply, providerOf, refusal, reply } from "./scripted-model";

/**
 * The real server, with its routes, its sign-in check, its queries and its
 * billing, on the database it is given or an in-memory one. What is outside of
 * it is stood in for: the model providers, Clerk and Polar. It runs in a process of its own, and
 * prints its port once it is ready.
 */
if (process.env.DATABASE_URL === undefined) {
  await startTestDatabase();
}
Object.assign(process.env, {
  ANTHROPIC_API_KEY: "lab",
  OPENAI_API_KEY: "lab",
  CLERK_SECRET_KEY: "sk_test_lab",
  CLERK_PUBLISHABLE_KEY: `pk_test_${btoa("clerk.lab.invalid$")}`,
});

let scripts: Scripts = {};
let faults: TakenFault[] = [];
let isSignedOut = false;
const state: LabState = { requests: [], modelCalls: [], charges: [] };

function takeFault(request: string): TakenFault | undefined {
  const fault = faults.find(
    ({ match, times }) => times > 0 && request.includes(match),
  );
  if (fault !== undefined) {
    fault.times -= 1;
  }
  return fault;
}

const realFetch = globalThis.fetch;
async function labFetch(
  input: Parameters<typeof fetch>[0],
  init?: Parameters<typeof fetch>[1],
): Promise<Response> {
  const request =
    input instanceof Request
      ? new Request(input, init)
      : new Request(input.toString(), init);
  const { hostname } = new URL(request.url);
  if (hostname === "127.0.0.1") {
    return realFetch(request);
  }
  if (hostname === "api.clerk.com") {
    return checkToken(await request.json());
  }
  const provider = providerOf(request.url);
  if (provider === null) {
    throw new Error(`lab: nothing stands in for ${hostname}`);
  }
  const planned = planReply(provider, await request.json(), scripts);
  state.modelCalls.push(planned.call);
  const fault = takeFault(`model:${planned.call.kind}`);
  await Bun.sleep((fault?.delayMs ?? 0) + (planned.step.delayMs ?? 0));
  return fault?.status === undefined
    ? reply(provider, planned.step, planned.request, init?.signal)
    : refusal(fault.status);
}
globalThis.fetch = Object.assign(labFetch, {
  preconnect: realFetch.preconnect,
});

/** Stands in for Clerk: a token `oat_<name>.<n>` belongs to `user_<name>`. */
function checkToken(body: unknown): Response {
  const { access_token: token } = z
    .object({ access_token: z.string() })
    .parse(body);
  const name = /^oat_(\w+)/.exec(token)?.[1];
  if (isSignedOut || name === undefined) {
    return Response.json(
      { errors: [{ code: "not_found", message: "unknown token" }] },
      { status: 404 },
    );
  }
  // Clerk's client reads JSON only under exactly this content type.
  return Response.json(
    {
      object: "clerk_idp_oauth_access_token",
      id: token,
      client_id: "lab",
      type: "oauth_token",
      subject: `user_${name}`,
      scopes: ["profile"],
      revoked: false,
      revocation_reason: null,
      expired: false,
      expiration: null,
      created_at: 0,
      updated_at: 0,
    },
    { headers: { "content-type": "application/json" } },
  );
}

const polar = createFakePolar(100_000);
const { setPaymentsService } = await import("@newcode/server/lib/payments");
setPaymentsService({
  ...polar.service,
  createCreditCheckout: async ({ successUrl }) => ({
    id: "co_lab",
    url: successUrl ?? "http://127.0.0.1/",
  }),
});
const { app } = await import("@newcode/server/app");
const { prisma } = await import("@newcode/db");

function apply(control: Control) {
  const next = controlSchema.parse(control);
  scripts = { ...scripts, ...next.scripts };
  faults = next.faults ?? faults;
  isSignedOut = next.signedOut ?? isSignedOut;
  if (next.credits !== undefined) {
    polar.setGranted(next.credits);
  }
  if (next.polarDown !== undefined) {
    polar.setDown(next.polarDown);
  }
}

const lab = new Hono()
  .get("/__lab/state", (c) =>
    c.json({
      ...state,
      charges: polar.events.map(({ credits }) => ({ credits })),
    }),
  )
  .post("/__lab/control", async (c) => {
    apply(await c.req.json());
    return c.json({});
  })
  .post("/__lab/sql", async (c) => {
    const rows = await prisma.$queryRawUnsafe(await c.req.text());
    return c.text(
      JSON.stringify(rows, (_key, value) =>
        typeof value === "bigint" ? Number(value) : value,
      ),
    );
  })
  .all("*", async (c) => {
    const request = `${c.req.method} ${c.req.path}`;
    const index = state.requests.push(request) - 1;
    const fault = takeFault(request);
    if (fault === undefined) {
      const response = await app.fetch(c.req.raw);
      state.requests[index] = `${request} ${response.status}`;
      return response;
    }
    await Bun.sleep(fault.hang ? 3_600_000 : (fault.delayMs ?? 0));
    if (fault.status !== undefined) {
      return new Response(fault.body ?? `lab ${fault.status}`, {
        status: fault.status,
      });
    }
    const response = await app.fetch(c.req.raw);
    return fault.cutAfterBytes === undefined || response.body === null
      ? response
      : new Response(cutAfter(response.body, fault.cutAfterBytes), response);
  });

function cutAfter(
  body: ReadableStream<Uint8Array>,
  bytes: number,
): ReadableStream<Uint8Array> {
  const reader = body.getReader();
  let left = bytes;
  return new ReadableStream({
    async pull(controller) {
      const { value, done } = await reader.read();
      if (done) {
        controller.close();
        return;
      }
      controller.enqueue(value.slice(0, left));
      left -= value.length;
      if (left <= 0) {
        await Bun.sleep(50);
        controller.error(new Error("lab: the connection broke"));
        void reader.cancel();
      }
    },
  });
}

const server = Bun.serve({
  hostname: "127.0.0.1",
  port: Number(process.env.LAB_PORT ?? 0),
  idleTimeout: 0,
  fetch: lab.fetch,
});
process.env.APP_URL = server.url.href;
process.env.NODE_ENV = "development";
console.log(JSON.stringify({ port: server.port }));
