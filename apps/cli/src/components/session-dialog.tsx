import { format, formatDistanceToNow, isToday, isYesterday } from "date-fns";
import { createElement, useEffect, useRef, useState } from "react";
import { client } from "../lib/client";
import { createDeleteKey } from "../lib/delete-key";
import { deleteSession, renameSession } from "../lib/sessions";
import { useTheme } from "../lib/theme";
import { useDialog } from "./dialog";
import { SearchListDialog } from "./search-list-dialog";
import { TextInputDialog } from "./text-input-dialog";

/** As much of a title as the warning has room for in 80 columns. */
const MAX_WARNING_TITLE_CHARS = 36;

type SessionOption = {
  id: string;
  label: string;
  metadata: string;
  group: string;
};

type SessionDialogProps = {
  onSessionSelect?: (id: string) => void;
  /** Called once the session it was opened in is deleted. */
  onOpenSessionDeleted?: () => void;
  openSessionId?: string | null;
};

/**
 * The user's sessions, newest first. Ctrl+D twice deletes one, and Ctrl+R
 * renames it.
 */
export function SessionDialog({
  onSessionSelect,
  onOpenSessionDeleted,
  openSessionId = null,
}: SessionDialogProps) {
  const theme = useTheme();
  const { openDialog, closeDialog } = useDialog();
  const [sessionOptions, setSessionOptions] = useState<SessionOption[]>([]);
  const [loading, setLoading] = useState(true);
  /** The session a first Ctrl+D picked: a second one deletes it. */
  const [deleting, setDeleting] = useState<string | null>(null);
  const removeRef = useRef(remove);
  removeRef.current = remove;
  const [deleteKey] = useState(() =>
    createDeleteKey({
      remove: (id) => removeRef.current(id),
      onArmedChange: setDeleting,
    }),
  );
  useEffect(() => () => deleteKey.dispose(), [deleteKey]);

  useEffect(() => {
    let cancelled = false;

    async function loadSessions() {
      const res = await client.sessions.$get();
      if (cancelled) {
        return;
      }
      if (!res.ok) {
        setLoading(false);
        return;
      }

      const data = await res.json();
      if (cancelled) {
        return;
      }

      setSessionOptions(
        data.sessions.map((session) => {
          const updatedAt = new Date(session.updatedAt);
          return {
            id: session.id,
            // The server falls back to the first prompt.
            label: session.title ?? "Session",
            metadata: formatSessionMetadata(updatedAt),
            group: formatSessionGroup(updatedAt),
          };
        }),
      );
      setLoading(false);
    }

    void loadSessions();

    return () => {
      cancelled = true;
    };
  }, []);

  async function remove(id: string) {
    if (!(await deleteSession(id))) {
      return;
    }
    setSessionOptions((options) =>
      options.filter((option) => option.id !== id),
    );
    if (id === openSessionId) {
      onOpenSessionDeleted?.();
    }
  }

  function rename({ id, label }: { id: string; label: string }) {
    openDialog({
      title: "Rename session",
      content: createElement(TextInputDialog, {
        title: "Rename session",
        placeholder: "A name for this session",
        initialValue: label,
        hint: "enter rename · esc keep the name",
        onSubmit: (title: string) => {
          closeDialog();
          void renameSession(id, title);
        },
      }),
    });
  }

  const deletingLabel = sessionOptions.find(({ id }) => id === deleting)?.label;

  return (
    <SearchListDialog
      title="Sessions"
      options={sessionOptions}
      maxWidth="96%"
      height={16}
      rowLayout="title-metadata"
      groupColor="#BD93F9"
      placeholder="Search"
      emptyMessage={loading ? "Loading sessions..." : "No sessions found"}
      footer={
        deletingLabel === undefined ? (
          <text>
            <strong>delete</strong>
            <span fg={theme.textMuted}> ctrl+d </span>
            <strong>rename</strong>
            <span fg={theme.textMuted}> ctrl+r</span>
          </text>
        ) : (
          <text fg={theme.warn}>
            {`ctrl+d again deletes "${shorten(deletingLabel)}" for good`}
          </text>
        )
      }
      onActiveOptionChange={({ id }) => deleteKey.moveTo(id)}
      onOptionKey={(key, option) => {
        if (!key.ctrl) {
          return false;
        }
        if (key.name === "d") {
          deleteKey.press(option.id, { repeated: key.repeated === true });
          return true;
        }
        if (key.name === "r") {
          rename(option);
          return true;
        }
        return false;
      }}
      onOptionSelect={(option) => onSessionSelect?.(option.id)}
    />
  );
}

function shorten(title: string): string {
  const line = title.replace(/\s+/g, " ").trim();
  return line.length > MAX_WARNING_TITLE_CHARS
    ? `${line.slice(0, MAX_WARNING_TITLE_CHARS - 1)}…`
    : line;
}

function formatSessionGroup(date: Date) {
  if (isToday(date)) {
    return "Today";
  }

  if (isYesterday(date)) {
    return "Yesterday";
  }

  return format(date, "EEE MMM d, yyyy");
}

function formatSessionMetadata(date: Date) {
  if (isToday(date)) {
    return format(date, "h:mm a");
  }

  return formatDistanceToNow(date, { addSuffix: true });
}
