import { realpathSync } from "node:fs";
import { type Checks, type ChecksRule, checkHistory } from "newcode-ai";
import {
  allowChecks,
  type Checkpoints,
  createTurnChecker,
  evaluateChecks,
  type FoundCheck,
  type TurnEnd,
} from "newcode-ai/client";
import type { CodingAgentUIMessage } from "newcode-ai/server";
import {
  createElement,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { type ChecksAnswer, ChecksDialog } from "../components/checks-dialog";
import { useDialog } from "../components/dialog";
import { toast } from "../components/toast";
import { client } from "../lib/client";
import { configService } from "../lib/config";
import { sandbox } from "../lib/sandbox";
import { workspaceRoot } from "../lib/workspace-root";

const workspace = realpathSync(workspaceRoot);

/** Answers that couldn't be saved; they hold until the CLI is closed. */
let unsavedRule: ChecksRule | null = null;

export const currentChecksRule = () =>
  unsavedRule ?? configService.getChecksRule(workspace);

/** Whether the user lets this project's checks run. */
export function areChecksAllowed(): boolean {
  return currentChecksRule()?.effect === "allow";
}

/** Runs the project's checks when the model stops, if the user allows it. */
export function useTurnChecks(sessionId: string, checkpoints: Checkpoints) {
  const { openDialog } = useDialog();
  const [runningCheck, setRunningCheck] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const checker = useMemo(() => {
    function ask(checks: readonly FoundCheck[]): Promise<ChecksAnswer> {
      return new Promise((resolve) => {
        openDialog({
          title: "Run these checks after edits?",
          content: createElement(ChecksDialog, { checks, onAnswer: resolve }),
        });
      });
    }

    async function allow(checks: readonly FoundCheck[]): Promise<ChecksAnswer> {
      const rule = currentChecksRule();
      const { effect, unknown } = evaluateChecks(rule, checks);
      if (effect !== "ask") {
        return effect;
      }
      const answer = await ask(unknown);
      if (answer !== "not-now") {
        saveChecksRule(
          answer === "allow" ? allowChecks(rule, unknown) : { effect: "deny" },
        );
      }
      return answer;
    }

    return createTurnChecker({
      workspaceRoot,
      checkpoints,
      allow,
      getPassEnv: configService.getPassEnv,
      sandbox,
    });
  }, [checkpoints, openDialog]);

  /** False if there is nothing to skip. */
  const skipChecks = useCallback((): boolean => {
    abortRef.current?.abort();
    return abortRef.current !== null;
  }, []);
  // Closing the CLI must not wait for a test run.
  useEffect(
    () => () => {
      skipChecks();
    },
    [skipChecks],
  );

  /** Checks the turn `messages` ends with; null if there is nothing to say. */
  const checkTurn = useCallback(
    async (
      messages: readonly CodingAgentUIMessage[],
      end: TurnEnd,
    ): Promise<Checks | null> => {
      const abort = new AbortController();
      abortRef.current = abort;
      try {
        return await checker.check({
          end,
          history: checkHistory(messages),
          sessionCredits: messages.at(-1)?.metadata?.sessionCredits ?? null,
          signal: abort.signal,
          onRun: setRunningCheck,
        });
      } finally {
        // A stopped turn's can end after the next one has begun.
        if (abortRef.current === abort) {
          abortRef.current = null;
          setRunningCheck(null);
        }
      }
    },
    [checker],
  );

  /** Keeps a result with its reply, so it is there when reopened. */
  const storeChecks = useCallback(
    async (messageId: string, checks: Checks) => {
      try {
        await client.sessions[":id"].messages[":messageId"].checks.$post({
          param: { id: sessionId, messageId },
          json: checks,
        });
      } catch {
        // The user has seen it, and the model gets it with the next request.
      }
    },
    [sessionId],
  );

  return { runningCheck, checkTurn, skipChecks, storeChecks };
}

/** Null makes the CLI ask again. */
export function saveChecksRule(rule: ChecksRule | null) {
  try {
    configService.setChecksRule(workspace, rule);
    unsavedRule = null;
  } catch {
    unsavedRule = rule;
    toast.warning("Your answer could not be saved", {
      description:
        "It holds until you close newcode. Check that its config folder is writable.",
      duration: 9000,
    });
  }
}
