import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import {
  type ChecksRule,
  type CodingModelId,
  checksRuleSchema,
  savedCodingModelIdSchema,
} from "newcode-ai";
import { z } from "zod";
import { type ThemeName, themeNames } from "./theme-names";

const configSchema = z.object({
  // An unknown model must not cost the other settings.
  modelId: savedCodingModelIdSchema.optional().catch(undefined),
  themeName: z.enum(themeNames).optional(),
  /**
   * What the user decided for a Workspace, by its real path. Never read from
   * the project itself: a cloned repository would decide for them.
   */
  projects: z
    .record(
      z.string(),
      z.object({ checks: checksRuleSchema.optional().catch(undefined) }),
    )
    .optional()
    .catch(undefined),
});

type NewcodeConfig = z.infer<typeof configSchema>;

const configDirectory = process.env.XDG_CONFIG_HOME
  ? join(process.env.XDG_CONFIG_HOME, "newcode")
  : join(homedir(), ".config", "newcode");
const configPath = join(configDirectory, "config.json");

export const configService = {
  getModelId() {
    return readConfig().modelId;
  },

  setModelId(modelId: CodingModelId) {
    try {
      writeConfig({ ...readConfig(), modelId });
    } catch {
      // Model selection should still work for the current session if config is not writable.
    }
  },

  getChecksRule(workspace: string): ChecksRule | null {
    return readConfig().projects?.[workspace]?.checks ?? null;
  },

  /** Throws if the config can't be written. */
  setChecksRule(workspace: string, checks: ChecksRule) {
    const config = readConfig();
    writeConfig({
      ...config,
      projects: {
        ...config.projects,
        [workspace]: { ...config.projects?.[workspace], checks },
      },
    });
  },

  getThemeName() {
    return readConfig().themeName;
  },

  setThemeName(themeName: ThemeName) {
    try {
      writeConfig({ ...readConfig(), themeName });
    } catch {
      // Theme selection should still work for the current session if config is not writable.
    }
  },
};

function readConfig(): NewcodeConfig {
  if (!existsSync(configPath)) {
    return {};
  }

  try {
    return configSchema.parse(JSON.parse(readFileSync(configPath, "utf8")));
  } catch {
    return {};
  }
}

function writeConfig(config: NewcodeConfig) {
  mkdirSync(dirname(configPath), { recursive: true });
  writeFileSync(configPath, `${JSON.stringify(config, null, 2)}\n`, "utf8");
}
