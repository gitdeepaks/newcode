import { z } from "zod";

/** Most characters one instruction file may contribute. */
export const INSTRUCTION_FILE_MAX_CHARS = 24_000;
/** Most characters all instruction files may contribute together. */
export const PROJECT_INSTRUCTIONS_MAX_CHARS = 48_000;
/** Most characters the directory tree may take in the environment block. */
export const ENVIRONMENT_TREE_MAX_CHARS = 1_600;
/** Room for the note that says a file was cut short. */
const TRUNCATION_NOTE_MAX_CHARS = 300;

export const projectInstructionSchema = z.object({
  /**
   * Where the file lives, for the model to cite: relative to the git root
   * for project files, `~/…` for user files.
   */
  path: z.string().min(1).max(1_024),
  scope: z.enum(["user", "project"]),
  content: z
    .string()
    .max(INSTRUCTION_FILE_MAX_CHARS + TRUNCATION_NOTE_MAX_CHARS),
});

export const projectEnvironmentSchema = z.object({
  /** The workspace root, with the home directory shown as `~`. */
  workingDirectory: z.string().min(1).max(1_024),
  /** Platform and release, such as `darwin 27.2.0`. */
  os: z.string().min(1).max(100),
  shell: z.string().min(1).max(100).nullable(),
  /** The local date, `YYYY-MM-DD`. */
  date: z.iso.date(),
  /**
   * Null outside a git repository. `changedPaths` counts what `git status`
   * lists, so an untracked directory counts once.
   */
  git: z
    .object({
      branch: z.string().max(255).nullable(),
      changedPaths: z.number().int().nonnegative(),
    })
    .nullable(),
  /** Top-level entries to depth 2, one per line, directories end in `/`. */
  tree: z.string().max(ENVIRONMENT_TREE_MAX_CHARS),
});

/**
 * The project's instruction files and environment, collected by the CLI
 * once per session and sent with each chat request.
 */
export const projectContextSchema = z.object({
  /** Most general first: user files, then the git root down to the workspace. */
  instructions: z
    .array(projectInstructionSchema)
    .max(32)
    .refine(
      (files) =>
        files.reduce((total, file) => total + file.content.length, 0) <=
        PROJECT_INSTRUCTIONS_MAX_CHARS + 32 * TRUNCATION_NOTE_MAX_CHARS,
      { message: "Project instructions are over the size limit" },
    ),
  environment: projectEnvironmentSchema,
});

export type ProjectInstruction = z.infer<typeof projectInstructionSchema>;
export type ProjectEnvironment = z.infer<typeof projectEnvironmentSchema>;
export type ProjectContext = z.infer<typeof projectContextSchema>;
