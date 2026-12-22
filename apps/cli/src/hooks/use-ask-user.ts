import type { AskUser } from "newcode-ai/client";
import { createElement, useMemo } from "react";
import { useDialog } from "../components/dialog";
import { QuestionDialog } from "../components/question-dialog";

let questionCount = 0;

/** Puts the agent's `question` to the user, in a dialog. */
export function useAskUser(): AskUser {
  const { openDialog } = useDialog();

  return useMemo(
    () =>
      function askUser(question) {
        return new Promise((resolve, reject) => {
          questionCount += 1;
          openDialog({
            title: "The agent asks",
            content: createElement(QuestionDialog, {
              // Each is a dialog of its own, so no answer can go to another.
              key: questionCount,
              question,
              onAnswer: (answer) =>
                answer === null
                  ? reject(
                      new Error(
                        "The user closed the question without answering. Go on with what you think best, and say what you assumed.",
                      ),
                    )
                  : resolve(answer),
            }),
          });
        });
      },
    [openDialog],
  );
}
