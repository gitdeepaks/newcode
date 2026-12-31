export type OAuthCallbackData = {
  code: string | undefined;
  state: string | undefined;
  error: string | undefined;
  errorDescription: string | undefined;
};

export type CallbackServerResult =
  | { status: "success"; data: OAuthCallbackData }
  | { status: "timeout" }
  | { status: "cancelled" };

export type CallbackServer = {
  redirectUri: string;
  waitForCallback: () => Promise<CallbackServerResult>;
  /**
   * The same with the address that would have been asked for here. Returns
   * what is wrong with it, or null.
   */
  finishWith: (address: string) => string | null;
  /** Nobody waits for the browser any more. */
  stop: () => void;
};

export function startCallbackServer(
  redirectUri: string,
  timeoutMs = 300_000,
): CallbackServer {
  const callbackUrl = new URL(redirectUri);
  const port = Number(callbackUrl.port);

  if (callbackUrl.protocol !== "http:" || !port) {
    throw new Error(
      "CLERK_OAUTH_REDIRECT_URI must be an http localhost URL with an explicit port",
    );
  }

  if (
    callbackUrl.hostname !== "localhost" &&
    callbackUrl.hostname !== "127.0.0.1"
  ) {
    throw new Error("CLERK_OAUTH_REDIRECT_URI must use localhost or 127.0.0.1");
  }

  let resolveCallback: (result: CallbackServerResult) => void;
  let settled = false;

  const callbackPromise = new Promise<CallbackServerResult>((resolve) => {
    resolveCallback = resolve;
  });

  const server = Bun.serve({
    hostname: callbackUrl.hostname,
    port,
    fetch(request) {
      const url = new URL(request.url);

      if (url.pathname !== callbackUrl.pathname) {
        return new Response("Not found", { status: 404 });
      }

      const data = readCallback(url);
      settle({ status: "success", data });

      if (data.error === "access_denied") {
        return htmlResponse("Sign-in cancelled", "You can close this window.");
      }

      if (data.error) {
        return htmlResponse(
          "Sign-in failed",
          "You can return to newcode.",
          400,
        );
      }

      return htmlResponse("Signed in", "You can return to newcode.");
    },
  });

  const timeout = setTimeout(() => {
    settle({ status: "timeout" });
  }, timeoutMs);

  function settle(result: CallbackServerResult) {
    if (settled) {
      return;
    }
    settled = true;
    clearTimeout(timeout);
    resolveCallback(result);
    // Frees the port at once; a page that is on its way still arrives.
    void server.stop();
  }

  return {
    redirectUri,
    waitForCallback: () => callbackPromise,
    finishWith(address) {
      const url = URL.parse(address.trim());
      const data = url === null ? null : readCallback(url);
      if (data === null || (data.code ?? data.error) === undefined) {
        return `That isn't it. It starts with ${redirectUri} and has "code=" in it.`;
      }
      settle({ status: "success", data });
      return null;
    },
    stop: () => settle({ status: "cancelled" }),
  };
}

function readCallback(url: URL): OAuthCallbackData {
  return {
    code: optionalSearchParam(url, "code"),
    state: optionalSearchParam(url, "state"),
    error: optionalSearchParam(url, "error"),
    errorDescription: optionalSearchParam(url, "error_description"),
  };
}

function optionalSearchParam(url: URL, name: string) {
  return url.searchParams.get(name) ?? undefined;
}

function htmlResponse(title: string, message: string, status = 200) {
  return new Response(
    `<!doctype html><html><body><h1>${escapeHtml(title)}</h1><p>${escapeHtml(message)}</p></body></html>`,
    {
      status,
      headers: { "content-type": "text/html; charset=utf-8" },
    },
  );
}

function escapeHtml(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}
