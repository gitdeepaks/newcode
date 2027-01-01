import type { Scenario } from "../scenario";
import { commands } from "./commands";
import { damaged } from "./damaged";
import { dialogs } from "./dialogs";
import { failures } from "./failures";
import { files } from "./files";
import { install } from "./install";
import { keys } from "./keys";
import { prompt } from "./prompt";
import { rough } from "./rough";
import { safety } from "./safety";
import { signIn } from "./sign-in";
import { strange } from "./strange";
import { stubborn } from "./stubborn";
import { trouble } from "./trouble";
import { undo } from "./undo";
import { work } from "./work";

export const scenarios: readonly Scenario[] = [
  ...prompt,
  ...commands,
  ...keys,
  ...dialogs,
  ...files,
  ...work,
  ...failures,
  ...signIn,
  ...install,
  ...trouble,
  ...rough,
  ...safety,
  ...strange,
  ...stubborn,
  ...undo,
  ...damaged,
];
