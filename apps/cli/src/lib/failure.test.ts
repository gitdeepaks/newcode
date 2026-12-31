import { expect, test } from "bun:test";
import { describeChatFailure, reasonOf, toChatFailure } from "./failure";
import { load } from "./load";

/** What `fetch` really throws when the connection breaks in an answer. */
async function cutOffError(): Promise<unknown> {
  const server = Bun.listen({
    hostname: "127.0.0.1",
    port: 0,
    socket: {
      data(socket) {
        socket.end("HTTP/1.1 200 OK\r\nContent-Length: 100\r\n\r\nhalf");
      },
    },
  });
  try {
    const response = await fetch(`http://127.0.0.1:${server.port}/`);
    await response.text();
  } catch (error) {
    return error;
  } finally {
    server.stop(true);
  }
  throw new Error("It didn't fail");
}

test("a broken connection is told in words for a user", async () => {
  const errors = [
    await cutOffError(),
    await fetch("http://127.0.0.1:1/").catch((error: unknown) => error),
    await fetch("http://no-such-host.invalid/").catch(
      (error: unknown) => error,
    ),
  ];
  for (const error of errors) {
    expect(error).toBeInstanceOf(Error);
    if (error instanceof Error) {
      expect(reasonOf(error)).toBe("the server can't be reached.");
      for (const isReply of [false, true]) {
        const { description } = describeChatFailure(toChatFailure(error), {
          isReply,
        });
        expect(description).toMatch(/^The (server|connection) /);
        expect(description).not.toMatch(/verbose|fetch|socket|url/i);
      }
    }
  }
});

test("another error keeps its own words", () => {
  const error = new Error("something else");
  expect(reasonOf(error)).toBe("something else");
  expect(describeChatFailure(toChatFailure(error)).description).toBe(
    "something else",
  );
});

test("a refusal of the server is told without its JSON", () => {
  const signedOut = toChatFailure(new Error('{"error":"Unauthorized"}'));
  expect(describeChatFailure(signedOut)).toEqual({
    title: "You are signed out",
    description: "Go to the home screen with Esc and run /login.",
  });
  const refused = toChatFailure(
    new Error('{"error":"Refused","message":"A subagent takes one prompt."}'),
  );
  expect(describeChatFailure(refused).description).toBe(
    "A subagent takes one prompt.",
  );
  const limited = JSON.stringify({ kind: "overloaded", message: "busy" });
  expect(toChatFailure(new Error(limited)).kind).toBe("overloaded");
});

test("load says why it failed: no answer, signed out, a status, or its own text", async () => {
  const answered = (status: number) => async () => new Response("", { status });
  const nothing = async () => null;
  expect(await load(answered(401), nothing)).toMatchObject({
    reason: "you are signed out. Run /login on the home screen.",
  });
  expect(await load(answered(500), nothing)).toMatchObject({
    reason: "the server answered 500.",
  });
  expect(await load(() => fetch("http://127.0.0.1:1/"), nothing)).toMatchObject(
    { reason: "the server can't be reached." },
  );
  expect(
    await load(answered(400), nothing, { 400: "the name is too long." }),
  ).toMatchObject({ reason: "the name is too long." });
});

test("a server that can't check sign-ins right now doesn't look like a sign-out", async () => {
  const loaded = await load(
    async () => new Response("", { status: 503 }),
    async () => null,
  );
  expect(loaded).toMatchObject({
    reason: "the server isn't ready right now. Try again in a moment.",
  });
  const body = JSON.stringify({
    error: "Sign-in unavailable",
    message:
      "The sign-in service doesn't answer right now. Try again in a moment.",
  });
  expect(describeChatFailure(toChatFailure(new Error(body)))).toEqual({
    title: "Message was not sent",
    description:
      "The sign-in service doesn't answer right now. Try again in a moment.",
  });
});

test("a model provider that stops in the middle of a reply", () => {
  for (const kind of ["overloaded", "timeout"] as const) {
    const failure = { kind, message: "ECONNRESET" };
    // The part that is there stays, so there is nothing to send again.
    expect(describeChatFailure(failure, { isReply: true })).toEqual({
      title: "The reply was cut off",
      description:
        "The model provider stopped in the middle of it. Ask newcode to go on, or switch models with /model.",
    });
    expect(describeChatFailure(failure).title).toStartWith("Model provider");
  }
});
