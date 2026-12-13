import { z } from "zod";

const creditsSchema = z.coerce.number().int().positive().max(1_000_000);

export type BudgetCommand =
  | { kind: "show" }
  /** Null removes the budget. */
  | { kind: "set"; budgetCredits: number | null }
  | { kind: "invalid" };

/** Reads `/budget`, `/budget 50` or `/budget off`. */
export function parseBudgetCommand(args: readonly string[]): BudgetCommand {
  const [value, ...rest] = args;
  if (value === undefined) {
    return { kind: "show" };
  }
  if (rest.length > 0) {
    return { kind: "invalid" };
  }
  if (value === "off") {
    return { kind: "set", budgetCredits: null };
  }
  const credits = creditsSchema.safeParse(value);
  return credits.success
    ? { kind: "set", budgetCredits: credits.data }
    : { kind: "invalid" };
}
