import { AGENT_HEADER } from "newcode-ai";

/**
 * Sends a chat request, and takes only a reply from newcode's server. The
 * sign-in page of a hotel's network comes with status 200 too, and the AI SDK
 * would find nothing in it, and say nothing.
 */
export async function fetchReply(
  send: () => Promise<Response>,
): Promise<Response> {
  const response = await send();
  const type = response.headers.get("content-type") ?? "";
  if (!response.ok || type.startsWith("text/event-stream")) {
    return response;
  }
  await response.body?.cancel();
  throw new Error(
    "Something else answered instead of newcode's server, such as the sign-in page of a network. Open a web page to check, then send the message again.",
  );
}

/**
 * Sends a chat request, and takes no reply from a server that doesn't say it
 * worked as the agent. One from before Agent Files would leave the agent out
 * without a word, and answer as a mode, with tools the file doesn't allow.
 */
export async function fetchAsAgent(
  name: string | null,
  send: () => Promise<Response>,
): Promise<Response> {
  const response = await fetchReply(send);
  if (
    name === null ||
    !response.ok ||
    response.headers.get(AGENT_HEADER) === name
  ) {
    return response;
  }
  await response.body?.cancel();
  throw new Error(
    `This server doesn't know agents from files yet, so it didn't work as ${name}. Press Tab for Build or Plan, or try again later.`,
  );
}
