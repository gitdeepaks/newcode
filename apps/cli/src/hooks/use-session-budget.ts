import type { ClientResponse } from "hono/client";
import { formatCredits } from "newcode-ai";
import { createElement } from "react";
import { useDialog } from "../components/dialog";
import { RaiseBudgetDialog } from "../components/raise-budget-dialog";
import { toast } from "../components/toast";
import { parseBudgetCommand } from "../lib/budget-command";
import { client } from "../lib/client";

type Budget = { budgetCredits: number | null; spentCredits: number };

/** The session's spending cap: `/budget`, and raising it once reached. */
export function useSessionBudget(sessionId: string) {
  const { openDialog, closeDialog } = useDialog();

  const setBudget = (budgetCredits: number | null) =>
    loadBudget(() =>
      client.sessions[":id"].budget.$put({
        param: { id: sessionId },
        json: { budgetCredits },
      }),
    );

  async function runBudgetCommand(args: readonly string[]) {
    const command = parseBudgetCommand(args);
    switch (command.kind) {
      case "invalid":
        toast.warning("Not a budget", {
          description:
            "Use /budget 50 to cap this session at 50 credits, or /budget off.",
        });
        return;
      case "show": {
        const budget = await loadBudget(() =>
          client.sessions[":id"].budget.$get({ param: { id: sessionId } }),
        );
        if (budget !== null) {
          toast.info(budgetTitle(budget.budgetCredits), {
            description: `${spentSoFar(budget)} Change it with /budget 50 or /budget off.`,
          });
        }
        return;
      }
      case "set": {
        const budget = await setBudget(command.budgetCredits);
        if (budget !== null) {
          toast.success(budgetTitle(budget.budgetCredits), {
            description: spentSoFar(budget),
          });
        }
        return;
      }
    }
  }

  /**
   * Offers the same allowance again. `onRaised` sends what was refused, and
   * `onKept` is called if the budget stays as it is. One of them is, once.
   */
  function offerToRaiseBudget(
    reached: {
      budgetCredits: number;
      spentCredits: number;
      isFixRound: boolean;
    },
    { onRaised, onKept }: { onRaised: () => void; onKept: () => void },
  ) {
    const raisedCredits = reached.spentCredits + reached.budgetCredits;
    let isRaising = false;
    async function raise() {
      if (isRaising) {
        return;
      }
      isRaising = true;
      closeDialog();
      if ((await setBudget(raisedCredits)) !== null) {
        onRaised();
      } else {
        onKept();
      }
    }
    openDialog({
      title: "Session budget reached",
      content: createElement(RaiseBudgetDialog, {
        spentCredits: reached.spentCredits,
        budgetCredits: reached.budgetCredits,
        isFixRound: reached.isFixRound,
        raisedCredits,
        onConfirm: () => void raise(),
        onClose: () => {
          if (!isRaising) {
            onKept();
          }
        },
      }),
    });
  }

  return { runBudgetCommand, offerToRaiseBudget };
}

/** Null if the request failed, which the user has then been told. */
async function loadBudget(
  request: () => Promise<
    | ClientResponse<Budget, 200, "json">
    | ClientResponse<{ error: string }, 404, "json">
  >,
): Promise<Budget | null> {
  try {
    const res = await request();
    if (res.ok) {
      return await res.json();
    }
    toastFailure(`The server returned HTTP ${res.status}.`);
  } catch (error) {
    toastFailure(error instanceof Error ? error.message : String(error));
  }
  return null;
}

function toastFailure(description: string) {
  toast.error("Could not reach the session budget", {
    description,
    duration: 9000,
  });
}

function budgetTitle(budgetCredits: number | null): string {
  return budgetCredits === null
    ? "No session budget"
    : `Session budget: ${formatCredits(budgetCredits)}`;
}

function spentSoFar({ spentCredits }: Budget): string {
  return `This session has spent ${formatCredits(spentCredits)}.`;
}
