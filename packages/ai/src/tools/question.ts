import type { ToolRunner } from "./definition";
import type { QuestionInput, QuestionOutput, toolSpecs } from "./specs";

/**
 * Puts the agent's question to the user. Resolves with their answer, or
 * rejects if they closed the question without one.
 */
export type AskUser = (
  question: QuestionInput,
  signal?: AbortSignal,
) => Promise<QuestionOutput>;

export const question: ToolRunner<(typeof toolSpecs)["question"]> =
  async function question(_workspaceRoot, input, options = {}) {
    if (options.askUser === undefined) {
      throw new Error(
        "No one can answer questions here. Decide yourself, and say in your reply what you assumed.",
      );
    }
    return options.askUser(input, options.signal);
  };
