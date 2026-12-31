import { type ChatError, describeChatError, parseChatError } from "newcode-ai";
import { z } from "zod";

/**
 * The words for what went wrong with a request. The errors of `fetch` are
 * written for programmers, so none of them may reach the user as they are.
 */

const UNREACHABLE = "the server can't be reached.";

/** Ends a sentence such as "Could not load your sessions: ". */
export function reasonOf(error: unknown): string {
  return isNoAnswer(error)
    ? UNREACHABLE
    : error instanceof Error
      ? error.message
      : String(error);
}

/** A reason that stands by itself. */
export function asSentence(reason: string): string {
  return reason.charAt(0).toUpperCase() + reason.slice(1);
}

/** The same for an answer that says no. */
export function reasonOfStatus(status: number): string {
  switch (status) {
    case 401:
      return "you are signed out. Run /login on the home screen.";
    case 503:
      return "the server isn't ready right now. Try again in a moment.";
    default:
      return `the server answered ${status}.`;
  }
}

export type ChatFailure =
  | ChatError
  | { kind: "unreachable" }
  | { kind: "signed_out" };

/** From the error of a chat request, whose message is what the server said. */
export function toChatFailure(error: Error): ChatFailure {
  if (isNoAnswer(error)) {
    return { kind: "unreachable" };
  }
  const known = parseChatError(error.message);
  if (known !== null) {
    return known;
  }
  const refusal = parseRefusal(error.message);
  if (refusal?.error === "Unauthorized") {
    return { kind: "signed_out" };
  }
  return {
    kind: "unknown",
    message: refusal?.message ?? refusal?.error ?? error.message,
  };
}

/** `isReply` is whether some of the reply was there already. */
export function describeChatFailure(
  failure: ChatFailure,
  { isReply = false }: { isReply?: boolean } = {},
): { title: string; description: string } {
  const title = isReply ? "The reply was cut off" : "Message was not sent";
  switch (failure.kind) {
    case "unreachable":
      return {
        title,
        description: isReply
          ? "The connection to the server broke. Check it, then ask newcode to go on."
          : "The server can't be reached. Check your connection, then send the message again.",
      };
    case "signed_out":
      return {
        title: "You are signed out",
        description: "Go to the home screen with Esc and run /login.",
      };
    case "unknown":
      return {
        title,
        description:
          failure.message.trim() ||
          "The server gave no reason. Try again in a moment.",
      };
    case "overloaded":
    case "timeout":
      return isReply
        ? {
            title,
            description:
              "The model provider stopped in the middle of it. Ask newcode to go on, or switch models with /model.",
          }
        : describeChatError(failure);
    default:
      return describeChatError(failure);
  }
}

/** Nobody answered, or the connection broke: Bun gives those a code. */
function isNoAnswer(error: unknown): boolean {
  return (
    error instanceof Error &&
    (error.name === "TimeoutError" ||
      ("code" in error && typeof error.code === "string"))
  );
}

const refusalSchema = z.object({
  error: z.string(),
  message: z.string().optional(),
});

/** What a route of the server says in JSON when it refuses. */
function parseRefusal(text: string): z.infer<typeof refusalSchema> | null {
  try {
    return refusalSchema.safeParse(JSON.parse(text)).data ?? null;
  } catch {
    return null;
  }
}
