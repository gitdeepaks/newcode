import { DEFAULT_MODE, modeSchema } from "newcode-ai";
import { z } from "zod";

export const chatLocationStateSchema = z
  .object({
    prompt: z.string().default(""),
    mode: modeSchema.default(DEFAULT_MODE),
    /** For a command from the home screen that this chat has to run. */
    commandTicket: z.string().optional(),
    /** For a subagent's session: the one it was opened from. */
    openedFrom: z.string().min(1).optional(),
  })
  .catch({ prompt: "", mode: DEFAULT_MODE });

export type ChatLocationState = z.infer<typeof chatLocationStateSchema>;
