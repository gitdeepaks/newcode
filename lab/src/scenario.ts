import type { Lab } from "./lab";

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
