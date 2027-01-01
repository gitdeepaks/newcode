import * as oauth from "oauth4webapi";
import { openInBrowser } from "../open-in-browser";
import { type AuthSession, LoginEndedError } from "./auth";
import { type OAuthCallbackData, startCallbackServer } from "./callback-server";
import { getAuthEnv } from "./env";

/** How long the sign-in server may take for one answer. */
const TIMEOUT_MS = 15_000;

export type SignInResult =
  | { status: "success"; session: AuthSession }
  | { status: "cancelled" }
  | { status: "timeout" }
  | { status: "error"; error: Error };

export type SignInAttempt = {
  /** The page to sign in on, for a browser that newcode can't open. */
  address: string;
  result: Promise<SignInResult>;
  /**
   * Goes on with the address that a browser on another computer ended on. That
   * one points to this computer, so the browser can't show it. Returns what is
   * wrong with it, or null.
   */
  finishWith: (address: string) => string | null;
  cancel: () => void;
};

export type LogoutResult =
  | { status: "success" }
  /** Removed here, but the sign-in server didn't confirm the end of it. */
  | { status: "local-only" };

let current: SignInAttempt | null = null;

/** Starts to sign in. An earlier attempt that isn't finished ends. */
export async function startSignIn(): Promise<SignInAttempt> {
  current?.cancel();
  const env = getAuthEnv();
  const authorizationServer = buildAuthorizationServer(env.CLERK_FRONTEND_API);
  const client: oauth.Client = { client_id: env.CLERK_OAUTH_CLIENT_ID };
  const codeVerifier = oauth.generateRandomCodeVerifier();
  const codeChallenge = await oauth.calculatePKCECodeChallenge(codeVerifier);
  const state = oauth.generateRandomState();
  const nonce = oauth.generateRandomNonce();
  const callbackServer = startCallbackServer(env.CLERK_OAUTH_REDIRECT_URI);
  const address = buildAuthorizeUrl({
    authorizationEndpoint: authorizationServer.authorization_endpoint,
    clientId: client.client_id,
    redirectUri: callbackServer.redirectUri,
    codeChallenge,
    state,
    nonce,
  });

  async function exchange(data: OAuthCallbackData): Promise<AuthSession> {
    const callbackParameters = oauth.validateAuthResponse(
      authorizationServer,
      client,
      new URLSearchParams({ code: data.code ?? "", state: data.state ?? "" }),
      state,
    );
    const tokenResponse = await oauth.authorizationCodeGrantRequest(
      authorizationServer,
      client,
      oauth.None(),
      callbackParameters,
      callbackServer.redirectUri,
      codeVerifier,
      { signal: AbortSignal.timeout(TIMEOUT_MS) },
    );
    const tokens = await oauth.processAuthorizationCodeResponse(
      authorizationServer,
      client,
      tokenResponse,
      { expectedNonce: nonce },
    );
    return toAuthSession(
      tokens,
      await fetchUser(authorizationServer, client, tokens.access_token),
    );
  }

  async function finish(): Promise<SignInResult> {
    const callback = await callbackServer.waitForCallback();
    if (callback.status !== "success") {
      return { status: callback.status };
    }
    const { data } = callback;
    if (data.error !== undefined && data.error !== "access_denied") {
      return {
        status: "error",
        error: new Error(data.errorDescription ?? data.error),
      };
    }
    if (data.error !== undefined || data.code === undefined) {
      return { status: "cancelled" };
    }
    try {
      return { status: "success", session: await exchange(data) };
    } catch (error) {
      return { status: "error", error: toError(error) };
    }
  }

  const attempt: SignInAttempt = {
    address,
    result: finish(),
    finishWith: callbackServer.finishWith,
    cancel: callbackServer.stop,
  };
  current = attempt;
  // Over SSH, or without a desktop, there may be no browser. The address is
  // on the screen, so that is no reason to stop.
  openInBrowser(address).catch(() => {});
  return attempt;
}

/** A new login for one that runs out. */
export async function renewLogin(session: AuthSession): Promise<AuthSession> {
  if (session.refreshToken === undefined) {
    throw new LoginEndedError();
  }
  const env = getAuthEnv();
  const authorizationServer = buildAuthorizationServer(env.CLERK_FRONTEND_API);
  const client: oauth.Client = { client_id: env.CLERK_OAUTH_CLIENT_ID };
  const tokenResponse = await oauth.refreshTokenGrantRequest(
    authorizationServer,
    client,
    oauth.None(),
    session.refreshToken,
    { signal: AbortSignal.timeout(TIMEOUT_MS) },
  );
  let tokens: oauth.TokenEndpointResponse;
  try {
    tokens = await oauth.processRefreshTokenResponse(
      authorizationServer,
      client,
      tokenResponse,
    );
  } catch (error) {
    throw error instanceof oauth.ResponseBodyError &&
      error.error === "invalid_grant"
      ? new LoginEndedError()
      : error;
  }
  try {
    const user = await fetchUser(
      authorizationServer,
      client,
      tokens.access_token,
    );
    return toAuthSession(tokens, user, session);
  } catch {
    // The old token counts no more, so the new one must not get lost over a
    // name.
    return { ...toAuthSession(tokens, null, session), user: session.user };
  }
}

async function fetchUser(
  authorizationServer: oauth.AuthorizationServer,
  client: oauth.Client,
  accessToken: string,
): Promise<oauth.UserInfoResponse> {
  const response = await oauth.userInfoRequest(
    authorizationServer,
    client,
    accessToken,
    { signal: AbortSignal.timeout(TIMEOUT_MS) },
  );
  return oauth.processUserInfoResponse(
    authorizationServer,
    client,
    oauth.skipSubjectCheck,
    response,
  );
}

export async function logoutAuthSession(
  session: AuthSession | null,
): Promise<LogoutResult> {
  if (!session?.refreshToken) {
    return { status: "success" };
  }

  try {
    const env = getAuthEnv();
    const authorizationServer = buildAuthorizationServer(
      env.CLERK_FRONTEND_API,
    );
    const client: oauth.Client = { client_id: env.CLERK_OAUTH_CLIENT_ID };
    const response = await oauth.revocationRequest(
      authorizationServer,
      client,
      oauth.None(),
      session.refreshToken,
      {
        additionalParameters: { token_type_hint: "refresh_token" },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      },
    );
    await oauth.processRevocationResponse(response);
    return { status: "success" };
  } catch {
    return { status: "local-only" };
  }
}

function buildAuthorizationServer(base: string): oauth.AuthorizationServer {
  return {
    issuer: base,
    authorization_endpoint: `${base}/oauth/authorize`,
    token_endpoint: `${base}/oauth/token`,
    revocation_endpoint: `${base}/oauth/token/revoke`,
    userinfo_endpoint: `${base}/oauth/userinfo`,
    introspection_endpoint: `${base}/oauth/token_info`,
  };
}

function buildAuthorizeUrl(input: {
  authorizationEndpoint: string | undefined;
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  state: string;
  nonce: string;
}) {
  if (!input.authorizationEndpoint) {
    throw new Error("Missing Clerk authorization endpoint");
  }

  const url = new URL(input.authorizationEndpoint);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", input.clientId);
  url.searchParams.set("redirect_uri", input.redirectUri);
  url.searchParams.set("scope", "openid profile email offline_access");
  url.searchParams.set("prompt", "login");
  url.searchParams.set("code_challenge", input.codeChallenge);
  url.searchParams.set("code_challenge_method", "S256");
  url.searchParams.set("state", input.state);
  url.searchParams.set("nonce", input.nonce);
  return url.toString();
}

function toAuthSession(
  tokens: oauth.TokenEndpointResponse,
  userInfo: oauth.UserInfoResponse | null,
  previousSession?: AuthSession,
): AuthSession {
  return {
    accessToken: tokens.access_token,
    refreshToken: tokens.refresh_token ?? previousSession?.refreshToken,
    idToken: tokens.id_token ?? previousSession?.idToken,
    expiresAt: tokens.expires_in
      ? new Date(Date.now() + tokens.expires_in * 1000).toISOString()
      : undefined,
    tokenType: tokens.token_type,
    scope: tokens.scope,
    user:
      userInfo === null
        ? undefined
        : {
            sub: userInfo.sub,
            email: userInfo.email,
            name: userInfo.name,
            imageUrl: userInfo.picture,
          },
  };
}

function toError(error: unknown) {
  return error instanceof Error ? error : new Error(String(error));
}
