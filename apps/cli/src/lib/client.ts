import type { AppType } from "@newcode/server/app";
import { hc } from "hono/client";
import { z } from "zod";
import { auth } from "./auth/user-auth";
import { buildServerUrl } from "./build-env";

const serverUrlSchema = z.url().transform((value) => value.replace(/\/+$/, ""));
const BASE_URL = serverUrlSchema.parse(
  buildServerUrl ?? process.env.SERVER_URL ?? "http://localhost:3000",
);

export const client = hc<AppType>(BASE_URL, {
  headers: getAuthHeaders,
});

/** The login ran out, and there is nobody to renew it. No sign-out. */
export class SignInUnreachableError extends Error {
  override name = "SignInUnreachableError";
  constructor() {
    super("the sign-in server can't be reached to renew your login.");
  }
}

/** Throws `SignInUnreachableError`, so that nothing is sent without a login. */
export async function getAuthHeaders(): Promise<Record<string, string>> {
  const result = await auth.current();
  switch (result.status) {
    case "authenticated":
      return { Authorization: `Bearer ${result.session.accessToken}` };
    case "signed-out":
      return {};
    case "unreachable":
      throw new SignInUnreachableError();
  }
}
