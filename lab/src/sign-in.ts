import { join } from "node:path";
import type { Subprocess } from "bun";

export type SignInMode =
  | "ok"
  /** The user presses "Cancel" on the page. */
  | "deny"
  /** The provider says that something is wrong. */
  | "error"
  /** The code can't be changed for a token, nor a login renewed. */
  | "token-fails"
  /** The answer isn't for this sign-in. */
  | "wrong-state";

const LIFETIME_S = 86_400;

/**
 * Stands in for the pages and the endpoints of the sign-in provider. A
 * refresh token counts once, as a careful provider has it.
 */
export function startSignIn(certificate: { key: string; cert: string }) {
  let mode: SignInMode = "ok";
  let renewalDelayMs = 0;
  let nonce = "";
  let tokens = 0;
  const used = new Set<string>();
  /** Each renewal that was asked for, and whether its token was used before. */
  const renewals: { reused: boolean }[] = [];

  const server = Bun.serve({
    hostname: "localhost",
    port: 0,
    tls: {
      key: Bun.file(certificate.key),
      cert: Bun.file(certificate.cert),
    },
    async fetch(request) {
      const url = new URL(request.url);
      switch (url.pathname) {
        case "/oauth/authorize":
          return authorize(url);
        case "/oauth/token":
          return token(new URLSearchParams(await request.text()));
        case "/oauth/userinfo":
          return Response.json({
            sub: "1",
            email: "tester@example.invalid",
            name: "Lab Tester",
          });
        case "/oauth/token/revoke":
          return new Response("");
        default:
          return new Response("Not found", { status: 404 });
      }
    },
  });
  const issuer = `https://localhost:${server.port}`;

  function authorize({ searchParams }: URL): Response {
    nonce = searchParams.get("nonce") ?? "";
    const back = new URL(searchParams.get("redirect_uri") ?? "");
    const answer: Record<string, string> =
      mode === "deny"
        ? { error: "access_denied" }
        : mode === "error"
          ? { error: "server_error", error_description: "Lab says no" }
          : { code: "lab" };
    const state = searchParams.get("state") ?? "";
    back.search = new URLSearchParams({
      ...answer,
      state: mode === "wrong-state" ? "another" : state,
      iss: issuer,
    }).toString();
    return Response.redirect(back.href, 302);
  }

  async function token(form: URLSearchParams): Promise<Response> {
    const renewed = form.get("refresh_token");
    if (renewed !== null) {
      const reused = used.has(renewed);
      renewals.push({ reused });
      await Bun.sleep(renewalDelayMs);
      if (reused) {
        return Response.json({ error: "invalid_grant" }, { status: 400 });
      }
    }
    if (mode === "token-fails") {
      return Response.json({ error: "server_error" }, { status: 500 });
    }
    if (renewed !== null) {
      used.add(renewed);
    }
    tokens += 1;
    return Response.json({
      access_token: `oat_1.${tokens}`,
      token_type: "bearer",
      refresh_token: `renew_${tokens}`,
      id_token: idToken(renewed === null ? { nonce } : {}),
      expires_in: LIFETIME_S,
    });
  }

  function idToken(more: object): string {
    const now = Math.floor(Date.now() / 1_000);
    const claims = { iss: issuer, aud: "lab_client", sub: "1", iat: now };
    return [
      encode({ alg: "RS256", typ: "JWT" }),
      encode({ ...claims, exp: now + 600, ...more }),
      // Nobody checks it: the token comes straight from the provider.
      Buffer.alloc(256, 1).toString("base64url"),
    ].join(".");
  }

  return {
    port: server.port ?? 0,
    renewals,
    set(next: { mode?: SignInMode; renewalDelayMs?: number }) {
      mode = next.mode ?? mode;
      renewalDelayMs = next.renewalDelayMs ?? renewalDelayMs;
    },
    stop: () => server.stop(true),
  };
}
export type SignIn = ReturnType<typeof startSignIn>;

const encode = (value: object) =>
  Buffer.from(JSON.stringify(value)).toString("base64url");

/** A certificate for `localhost`, for this run only. */
export async function makeCertificate(
  dir: string,
): Promise<{ key: string; cert: string }> {
  const key = join(dir, "lab.key");
  const cert = join(dir, "lab.crt");
  const made: Subprocess = Bun.spawn(
    [
      ...["openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes"],
      ...["-keyout", key, "-out", cert, "-days", "2"],
      ...["-subj", "/CN=localhost"],
      ...["-addext", "subjectAltName=DNS:localhost"],
    ],
    { stdout: "ignore", stderr: "ignore" },
  );
  if ((await made.exited) !== 0) {
    throw new Error("openssl can't make a certificate");
  }
  return { key, cert };
}
