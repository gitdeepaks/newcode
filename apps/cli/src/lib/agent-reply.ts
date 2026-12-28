import { AGENT_HEADER } from "newcode-ai";

/**
 * Sends a chat request, and takes no reply from a server that doesn't say it
 * worked as the agent. One from before Agent Files would leave the agent out
 * without a word, and answer as a mode, with tools the file doesn't allow.
 */
export async function fetchAsAgent(
  name: string | null,
  send: () => Promise<Response>,
): Promise<Response> {
  const response = await send();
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
