import type { Scenario } from "../scenario";
import { failures } from "./failures";
import { prompt } from "./prompt";
import { signIn } from "./sign-in";

export const scenarios: readonly Scenario[] = [
  ...prompt,
  ...failures,
  ...signIn,
];
