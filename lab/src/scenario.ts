import type { Lab } from "./lab";
import type { Terminal } from "./terminal";

export type Scenario = {
  /** Says what holds, as a test's name does. */
  name: string;
  /** Alone, as it needs the computer for itself or measures it. */
  alone?: boolean;
  /** Without one it runs everywhere. */
  platform?: NodeJS.Platform;
  /** For one that takes long on purpose. */
  timeoutS?: number;
  run: (lab: Lab) => Promise<void>;
};

/** What the prompt suggests once a turn is over: the next message can go. */
export const IDLE = "Add a test for it";

/** Opens newcode, sends a message, and waits for the end of its turn. */
export async function chat(
  lab: Lab,
  message = "say hi",
  size: { width?: number; height?: number } = {},
): Promise<Terminal> {
  const window = await lab.newcode(size);
  await window.say(message);
  await window.waitFor(IDLE, 20);
  return window;
}
