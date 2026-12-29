import {
  agentModel,
  type CodingModelId,
  getCodingModel,
  modeRegistry,
} from "newcode-ai";
import { useState } from "react";
import { type AgentChoice, choiceOf, isMain } from "../lib/agent-choice";
import { agentFiles } from "../lib/definition-files";
import { useTheme } from "../lib/theme";
import { TRUST_MARKS } from "../lib/trusted-files";
import { asCustom } from "../lib/turn-agent";
import { describeProblem } from "../lib/watched-files";
import {
  SearchListDialog,
  type SearchListDialogOption,
} from "./search-list-dialog";

type Row = SearchListDialogOption & {
  /** Null for one that can't be selected. */
  choice: AgentChoice | null;
  /** Said below the list for the active row, where there is room. */
  details: string;
};

/** `/agents`: whom the user can work with, and the files that can't be used. */
export function AgentsDialog({
  active,
  modelId,
  onSelect,
}: {
  active: AgentChoice;
  /** The user's, which a file's model is compared with. */
  modelId: CodingModelId;
  onSelect: (choice: AgentChoice) => void;
}) {
  const theme = useTheme();
  const { items, problems } = agentFiles.use();
  const rows: Row[] = [
    ...modeRegistry.map(({ name, label, instructions }) => ({
      id: `mode ${name}`,
      group: "newcode",
      label,
      description: "",
      details: instructions.purpose,
      choice: { mode: name, name: null },
    })),
    ...items.map((agent) => {
      const { definition, source, trust, path, notes } = agent;
      const model = agentModel(asCustom(agent), modelId);
      return {
        id: `file ${definition.name}`,
        group: source === "user" ? "Yours" : "This project's",
        label: definition.name,
        description: `${TRUST_MARKS[trust]}${definition.description}`,
        details: [
          path,
          ...(isMain(agent)
            ? []
            : [`only a subagent: write @${definition.name} in a message`]),
          `tools: ${definition.tools.join(", ")}`,
          ...(model.note === null
            ? []
            : [
                `${model.note}, so it is ${getCodingModel(model.modelId).label}`,
              ]),
          ...notes,
        ].join(" · "),
        choice: isMain(agent) ? choiceOf(agent) : null,
      };
    }),
    ...problems.map((problem) => ({
      id: `problem ${problem.path}`,
      group: "Can't be used",
      label: problem.file,
      description: "",
      details: describeProblem(problem),
      choice: null,
    })),
  ];
  const [activeId, setActiveId] = useState(
    active.name === null ? `mode ${active.mode}` : `file ${active.name}`,
  );
  const row = rows.find(({ id }) => id === activeId);

  return (
    <SearchListDialog
      title="Agents"
      options={rows}
      maxWidth={90}
      activeOptionId={activeId}
      initialActiveIndex={Math.max(
        0,
        rows.findIndex(({ id }) => id === activeId),
      )}
      placeholder="Search agents"
      emptyMessage="No agents found"
      footer={
        row === undefined ? null : (
          <text fg={theme.textMuted} wrapMode="word">
            {row.details}
          </text>
        )
      }
      onActiveOptionChange={({ id }) => setActiveId(id)}
      onOptionSelect={({ id }) => {
        const choice = rows.find((each) => each.id === id)?.choice ?? null;
        if (choice !== null) {
          onSelect(choice);
        }
      }}
    />
  );
}
