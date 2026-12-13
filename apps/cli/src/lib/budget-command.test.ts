import { expect, test } from "bun:test";
import { type BudgetCommand, parseBudgetCommand } from "./budget-command";

test.each<{ args: string[]; command: BudgetCommand }>([
  { args: [], command: { kind: "show" } },
  { args: ["50"], command: { kind: "set", budgetCredits: 50 } },
  { args: ["off"], command: { kind: "set", budgetCredits: null } },
  { args: ["0"], command: { kind: "invalid" } },
  { args: ["-5"], command: { kind: "invalid" } },
  { args: ["2.5"], command: { kind: "invalid" } },
  { args: ["lots"], command: { kind: "invalid" } },
  { args: ["50", "credits"], command: { kind: "invalid" } },
])("/budget $args", ({ args, command }) => {
  expect(parseBudgetCommand(args)).toEqual(command);
});
