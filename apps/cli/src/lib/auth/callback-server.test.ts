import { expect, test } from "bun:test";
import { startCallbackServer } from "./callback-server";

function freePort(): number {
  const server = Bun.serve({ port: 0, fetch: () => new Response("") });
  const { port } = server;
  server.stop(true);
  if (port === undefined) {
    throw new Error("No port");
  }
  return port;
}

const start = (port: number, timeoutMs?: number) =>
  startCallbackServer(`http://127.0.0.1:${port}/oauth/callback`, timeoutMs);

test("gives what the browser brought, and shows a page", async () => {
  const port = freePort();
  const server = start(port);

  expect((await fetch(`http://127.0.0.1:${port}/favicon.ico`)).status).toBe(
    404,
  );
  const page = await fetch(`${server.redirectUri}?code=c&state=s`);
  expect(await page.text()).toContain("Signed in");
  expect(await server.waitForCallback()).toMatchObject({
    status: "success",
    data: { code: "c", state: "s" },
  });
});

test("another attempt can use the port at once", async () => {
  const port = freePort();
  for (const end of ["stop", "answer"]) {
    const server = start(port);
    if (end === "stop") {
      server.stop();
      expect(await server.waitForCallback()).toEqual({ status: "cancelled" });
    } else {
      await fetch(`${server.redirectUri}?error=access_denied`);
    }
  }
  start(port).stop();
});

test("the address from a browser on another computer does as well", async () => {
  const server = start(freePort());

  for (const wrong of ["", "hello", "https://example.com/", "code=c"]) {
    expect(server.finishWith(wrong)).toContain("That isn't it");
  }
  expect(
    server.finishWith(`  ${server.redirectUri}?code=c&state=s\n`),
  ).toBeNull();
  expect(await server.waitForCallback()).toMatchObject({
    status: "success",
    data: { code: "c", state: "s" },
  });
});

test("gives up after a while", async () => {
  expect(await start(freePort(), 10).waitForCallback()).toEqual({
    status: "timeout",
  });
});

test("an error page shows no markup from the address", async () => {
  const server = start(freePort());
  const page = await fetch(
    `${server.redirectUri}?error=x&error_description=<script>`,
  );
  expect(page.status).toBe(400);
  expect(await page.text()).not.toContain("<script>");
});
