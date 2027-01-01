import type { PermissionRule } from "newcode-ai";
import { projectFolder, withheldNames } from "newcode-ai/client";
import { useState } from "react";
import { useLatestState } from "../hooks/use-latest-state";
import { currentChecksRule, saveChecksRule } from "../hooks/use-turn-checks";
import { cliOptions } from "../lib/cli-options";
import { configPath, configService } from "../lib/config";
import { forgetProgram, programsFor } from "../lib/git-programs";
import { oneLine } from "../lib/one-line";
import { keepsSecrets } from "../lib/own-env";
import { areRulesReadable, removeRule, rulesFor } from "../lib/permissions";
import { sandbox } from "../lib/sandbox";
import { useTheme } from "../lib/theme";
import { forgetFile, trustedFiles } from "../lib/trusted-files";
import { useTuiLayer } from "../lib/tui-layer-manager";
import { Dialog } from "./dialog";

/** The most names that are listed. */
const MAX_NAMES = 8;

type Row = { key: string; where: string; text: string; remove: () => void };

/** What the user has allowed, to take back, and what commands can't see. */
export function PermissionsDialog({ sessionId }: { sessionId: string | null }) {
  const theme = useTheme();
  const [selected, setSelected, selectedRef] = useLatestState(0);
  const [, setVersion] = useState(0);

  const rows: Row[] = (["session", "project"] as const).flatMap((scope) =>
    rulesFor(scope, sessionId).map((rule) => ({
      key: `${scope} ${rule.effect} ${rule.tool} ${rule.match}`,
      where: `this ${scope}`,
      text: describe(rule),
      remove: () => removeRule(scope, sessionId, rule),
    })),
  );
  const checks = currentChecksRule();
  if (checks !== null) {
    rows.push({
      key: "checks",
      where: "this project",
      text:
        checks.effect === "allow"
          ? `checks after edits: ${checks.commands.map(({ command }) => command).join(", ")}`
          : "checks after edits: never",
      remove: () => saveChecksRule(null),
    });
  }
  for (const file of trustedFiles()) {
    rows.push({
      key: `file ${file.scope} ${file.path}`,
      where: `this ${file.scope}`,
      text: `${file.path.startsWith(`${projectFolder("agents")}/`) ? "agent" : "command"} file: ${oneLine(file.path, 200)}`,
      remove: () => forgetFile(file),
    });
  }
  for (const scope of ["session", "project"] as const) {
    for (const setting of programsFor(scope, sessionId)) {
      const { name, program, folder, digest } = setting;
      const place = folder === "" ? "" : ` in ${oneLine(folder, 80)}`;
      rows.push({
        key: `git ${scope} ${digest}`,
        where: `this ${scope}`,
        text: `started by git: ${oneLine(program, 200)} (${oneLine(name, 80)}${place})`,
        remove: () => forgetProgram(scope, sessionId, setting),
      });
    }
  }
  const current = Math.min(selected, rows.length - 1);
  const globalRules = rulesFor("global", sessionId);
  const kept = withheldNames(configService.getPassEnv());

  function remove(index: number) {
    rows[index]?.remove();
    setVersion((version) => version + 1);
  }

  useTuiLayer({
    // Takes the keyboard from the prompt behind it.
    takesFocus: true,
    onKey: (key) => {
      const current = Math.min(selectedRef.current, rows.length - 1);
      switch (key.name) {
        case "up":
          setSelected(Math.max(0, current - 1));
          return true;
        case "down":
          setSelected(Math.max(0, Math.min(rows.length - 1, current + 1)));
          return true;
        case "x":
        case "delete":
        case "backspace":
          remove(current);
          return true;
        default:
          return false;
      }
    },
  });

  return (
    <Dialog title="Permissions" maxWidth={84}>
      <box flexDirection="column" gap={1}>
        <text fg={theme.textSecondary} wrapMode="word">
          {cliOptions.yolo
            ? "newcode was started with --yolo, so it doesn't ask. It still refuses a few commands, such as sudo, and never lets one out of its sandbox."
            : "newcode asks before commands that delete, discard work or reach outside the project. File edits run, since /undo covers them."}
        </text>
        <text
          fg={sandbox.isOn ? theme.textSecondary : theme.warn}
          wrapMode="word"
        >
          {sandbox.isOn
            ? "Commands run in newcode's sandbox. They can write only to the project, temporary folders and a cache, and can't read the secrets that newcode knows by name or place, such as ~/.ssh and an .env that isn't in git. They can read your other files, overwrite an .env and use the network. To leave the sandbox, a command needs your yes."
            : `No sandbox: ${sandbox.reason}. Commands run with all your access, so newcode also asks before any command that isn't known to only read.`}
        </text>
        {areRulesReadable() ? null : (
          <text fg={theme.danger} wrapMode="word">
            The rules in your config.json can't be read, so newcode asks about
            every command and edit. Fix the file, or remove them.
          </text>
        )}
        <box flexDirection="column">
          {rows.length === 0 ? (
            <text fg={theme.textMuted}>You haven't allowed anything yet.</text>
          ) : (
            rows.map((row, index) => (
              <text key={row.key} onMouseDown={() => setSelected(index)}>
                <span fg={index === current ? theme.success : theme.textMuted}>
                  {index === current ? "❯ " : "  "}
                </span>
                {row.text}
                <span fg={theme.textMuted}>{`  ${row.where}`}</span>
              </text>
            ))
          )}
        </box>
        {globalRules.length === 0 ? null : (
          <text fg={theme.textSecondary} wrapMode="word">
            {`For every project: ${globalRules.map(describe).join(" · ")}`}
          </text>
        )}
        {kept.length === 0 ? null : (
          <text fg={theme.textSecondary} wrapMode="word">
            {`Variables kept from commands: ${kept.slice(0, MAX_NAMES).join(", ")}${kept.length > MAX_NAMES ? ` and ${kept.length - MAX_NAMES} more` : ""}. To let commands see one, add its name to "passEnv" and start newcode again.`}
          </text>
        )}
        {keepsSecrets() ? (
          <text fg={theme.warn} wrapMode="word">
            {`A program that a command starts can still read them from newcode itself: Bun ${Bun.version} can't start it without them. "bun upgrade" helps.`}
          </text>
        ) : null}
        <text fg={theme.textMuted} wrapMode="word">
          {`${rows.length === 0 ? "" : "↑↓ choose · x take back · "}esc close. Settings: ${configPath}`}
        </text>
      </box>
    </Dialog>
  );
}

function describe({ effect, tool, match }: PermissionRule): string {
  const subject = tool === "bash" ? "" : `${tool} `;
  return `${effect}: ${subject}${oneLine(match, 200)}`;
}
