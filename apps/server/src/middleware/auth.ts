import {
  type AuthObject,
  type ClerkClient,
  createClerkClient,
} from "@clerk/backend";
import { createMiddleware } from "hono/factory";

export type AuthVariables = {
  Variables: {
    auth: Extract<AuthObject, { isAuthenticated: true }>;
    userId: string;
  };
};

let clerkClient: ClerkClient | undefined;

function getClerkClient(): ClerkClient | { error: string } {
  const secretKey = process.env.CLERK_SECRET_KEY;
  if (!secretKey) {
    return { error: "CLERK_SECRET_KEY is not set" };
  }

  const publishableKey = process.env.CLERK_PUBLISHABLE_KEY;
  if (!publishableKey) {
    return { error: "CLERK_PUBLISHABLE_KEY is not set" };
  }

  clerkClient ??= createClerkClient({ publishableKey, secretKey });
  return clerkClient;
}

export const authMiddleware = createMiddleware<AuthVariables>(
  async (c, next) => {
    const client = getClerkClient();
    if ("error" in client) {
      return c.json({ error: client.error }, 500);
    }

    const requestState = await client.authenticateRequest(c.req.raw, {
      acceptsToken: ["session_token", "oauth_token"],
    });
    if (!requestState.isAuthenticated) {
      // Clerk said neither yes nor no. A 401 would tell people with a good
      // login to sign in again, which can't work either while Clerk is down.
      if (requestState.reason === "unexpected-error") {
        return c.json(
          {
            error: "Sign-in unavailable",
            message:
              "The sign-in service doesn't answer right now. Try again in a moment.",
          },
          503,
        );
      }
      return c.json({ error: "Unauthorized" }, 401);
    }

    const auth = requestState.toAuth();
    if (!("userId" in auth) || typeof auth.userId !== "string") {
      return c.json({ error: "Unauthorized" }, 401);
    }

    c.set("auth", auth);
    c.set("userId", auth.userId);
    await next();
  },
);
