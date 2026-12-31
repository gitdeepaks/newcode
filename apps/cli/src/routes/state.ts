import { DEFAULT_MODE, DEFINITION_NAME, modeSchema } from "newcode-ai";
import { z } from "zod";

export const chatLocationStateSchema = z
  .object({
    prompt: z.string().default(""),
    /** What the user typed for it, if that was a command. */
    typed: z.string().optional(),
    /** What the chat works in, and the agent from a file that is selected. */
    mode: modeSchema.default(DEFAULT_MODE),
    agent: z.string().regex(DEFINITION_NAME).optional(),
    /** For the agent that the first message is for, as the user allowed it. */
    agentTicket: z.string().optional(),
    /** For a command from the home screen that this chat has to run. */
    commandTicket: z.string().optional(),
    /** For a subagent's session: the one it was opened from. */
    openedFrom: z.string().min(1).optional(),
  })
  .catch({ prompt: "", mode: DEFAULT_MODE });

export type ChatLocationState = z.infer<typeof chatLocationStateSchema>;
