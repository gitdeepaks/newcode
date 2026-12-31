import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  type ChecksRule,
  type CodingModelId,
  checksRuleSchema,
  type PermissionRule,
  permissionRulesSchema,
  savedCodingModelIdSchema,
} from "newcode-ai";
import { type ProgramSetting, programSettingSchema } from "newcode-ai/client";
import { z } from "zod";
import { getConfigRoot } from "./config-paths";
import { replaceFile } from "./replace-file";
import { type ThemeName, themeNames } from "./theme-names";

const projectSchema = z.looseObject({
  checks: checksRuleSchema.optional().catch(undefined),
  /** SHA-256 of the project's files that the user said yes to, by path. */
  trustedFiles: z.record(z.string(), z.string()).optional().catch(undefined),
  /** Programs in the project's git settings that the user said yes to. */
  trustedGitPrograms: z.array(programSettingSchema).optional().catch(undefined),
});

/**
 * What the user decided, in one file of their own. Never read from a project:
 * a cloned repository would decide for them. Each setting is read by itself,
 * so a mistake in one doesn't cost the others.
 */
const configSchema = z.looseObject({
  // An unknown model must not cost the other settings.
  modelId: savedCodingModelIdSchema.optional().catch(undefined),
  themeName: z.enum(themeNames).optional().catch(undefined),
  /** Variables of the user's environment that commands may see, by name. */
  passEnv: z.array(z.string()).optional().catch(undefined),
  /** Only `false` turns the sandbox off (ADR-0017); a mistake leaves it on. */
  sandbox: z.boolean().optional().catch(undefined),
  /**
   * Only `true` lets newcode read `~/.claude/CLAUDE.md`, which goes to our
   * server and the model provider; a mistake leaves it off.
   */
  readClaudeMd: z.boolean().optional().catch(undefined),
  /** By the Workspace's real path. */
  projects: z.record(z.string(), projectSchema).optional().catch(undefined),
});

type NewcodeConfig = z.infer<typeof configSchema>;

const jsonObjectSchema = z.record(z.string(), z.unknown());

/** The rules, which must not be lost without the user knowing. */
const rulesSchema = z.object({
  permissions: permissionRulesSchema.default([]),
  projects: z
    .record(
      z.string(),
      z.object({ permissions: permissionRulesSchema.default([]) }),
    )
    .default({}),
});

export type PermissionSettings = {
  /** For every project. Written by hand. */
  global: PermissionRule[];
  /** What the user always allowed in this one. */
  project: PermissionRule[];
  /** False if there are rules that can't be read. */
  isReadable: boolean;
};

export const configPath = join(getConfigRoot(), "config.json");

export const configService = {
  /** False for a file that isn't JSON: none of it counts, nor is it changed. */
  isReadable(): boolean {
    return readRaw() !== null;
  },

  getModelId() {
    return readConfig().modelId;
  },

  setModelId(modelId: CodingModelId) {
    try {
      updateConfig((config) => ({ ...config, modelId }));
    } catch {
      // Model selection should still work for the current session if config is not writable.
    }
  },

  getChecksRule(workspace: string): ChecksRule | null {
    return readConfig().projects?.[workspace]?.checks ?? null;
  },

  /** Null makes the CLI ask again. Throws if the config can't be written. */
  setChecksRule(workspace: string, checks: ChecksRule | null) {
    updateProject(workspace, ({ checks: _earlier, ...project }) => ({
      ...project,
      ...(checks === null ? {} : { checks }),
    }));
  },

  /** By the file's path in the project (ADR-0020). */
  getTrustedFiles(workspace: string): Readonly<Record<string, string>> {
    return readConfig().projects?.[workspace]?.trustedFiles ?? {};
  },

  /** Null makes the CLI ask again. Throws if the config can't be written. */
  setTrustedFile(workspace: string, path: string, digest: string | null) {
    updateProject(workspace, (project) => {
      const { [path]: _earlier, ...others } =
        projectSchema.parse(project).trustedFiles ?? {};
      return {
        ...project,
        trustedFiles: digest === null ? others : { ...others, [path]: digest },
      };
    });
  },

  getTrustedPrograms(workspace: string): readonly ProgramSetting[] {
    return readConfig().projects?.[workspace]?.trustedGitPrograms ?? [];
  },

  /** Throws if the config can't be written. */
  setTrustedPrograms(
    workspace: string,
    trustedGitPrograms: readonly ProgramSetting[],
  ) {
    updateProject(workspace, (project) => ({ ...project, trustedGitPrograms }));
  },

  getPermissions(workspace: string): PermissionSettings {
    const raw = readRaw();
    const rules = rulesSchema.safeParse(raw);
    return rules.success
      ? {
          global: rules.data.permissions,
          project: rules.data.projects[workspace]?.permissions ?? [],
          isReadable: true,
        }
      : { global: [], project: [], isReadable: false };
  },

  /**
   * Throws if the config can't be written, or has rules that can't be read:
   * they would be lost, and one of them may say no.
   */
  setProjectPermissions(
    workspace: string,
    permissions: readonly PermissionRule[],
  ) {
    if (!configService.getPermissions(workspace).isReadable) {
      throw new Error(`${configPath} has permission rules that can't be read`);
    }
    updateProject(workspace, (project) => ({ ...project, permissions }));
  },

  getPassEnv(): string[] {
    return readConfig().passEnv ?? [];
  },

  /** Whether commands run in the sandbox. `--yolo` doesn't change it. */
  isSandboxOn(): boolean {
    return readConfig().sandbox !== false;
  },

  /** Whether the model may be sent the user's `~/.claude/CLAUDE.md`. */
  readsClaudeMd(): boolean {
    return readConfig().readClaudeMd === true;
  },

  getThemeName() {
    return readConfig().themeName;
  },

  setThemeName(themeName: ThemeName) {
    try {
      updateConfig((config) => ({ ...config, themeName }));
    } catch {
      // Theme selection should still work for the current session if config is not writable.
    }
  },
};

/** Null if the file is there but isn't a JSON object. */
function readRaw(): Record<string, unknown> | null {
  if (!existsSync(configPath)) {
    return {};
  }
  try {
    return jsonObjectSchema.parse(JSON.parse(readFileSync(configPath, "utf8")));
  } catch {
    return null;
  }
}

function readConfig(): NewcodeConfig {
  return configSchema.parse(readRaw() ?? {});
}

/**
 * Changes the file as it is, keeping what this version doesn't know or can't
 * read. Throws if it isn't JSON: the user is probably editing it.
 */
function updateConfig(
  change: (config: Record<string, unknown>) => Record<string, unknown>,
) {
  const config = readRaw();
  if (config === null) {
    throw new Error(`${configPath} isn't valid JSON`);
  }
  replaceFile(configPath, `${JSON.stringify(change(config), null, 2)}\n`);
}

function updateProject(
  workspace: string,
  change: (project: Record<string, unknown>) => Record<string, unknown>,
) {
  updateConfig((config) => {
    const projects = jsonObjectSchema.catch({}).parse(config.projects);
    const project = jsonObjectSchema.catch({}).parse(projects[workspace]);
    return {
      ...config,
      projects: { ...projects, [workspace]: change(project) },
    };
  });
}
