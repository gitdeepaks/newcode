import type { ScrollBoxRenderable } from "@opentui/core";
import { useTerminalDimensions } from "@opentui/react";
import type { InferResponseType } from "hono/client";
import { formatCredits } from "newcode-ai";
import { plainLine } from "newcode-ai/client";
import { useEffect, useRef, useState } from "react";
import type { AuthSession } from "../lib/auth/auth";
import { auth } from "../lib/auth/user-auth";
import { client } from "../lib/client";
import { asSentence } from "../lib/failure";
import { load } from "../lib/load";
import { useTheme } from "../lib/theme";
import { useTuiLayer } from "../lib/tui-layer-manager";
import { Dialog } from "./dialog";
import { SCROLL_KEYS } from "./diff-dialog";

type UsageState =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "success"; usage: Usage };

type Usage = InferResponseType<typeof client.payments.usage.$get, 200>;

export function UsageDialog() {
  const [user] = useState(() => auth.stored()?.user);
  const [state, setState] = useState<UsageState>({ status: "loading" });

  useEffect(() => {
    let cancelled = false;

    async function loadUsage() {
      const loaded = await load(
        (options) => client.payments.usage.$get(undefined, options),
        async (res) => (res.status === 200 ? await res.json() : null),
      );
      if (cancelled) return;
      setState(
        loaded.ok
          ? { status: "success", usage: loaded.value }
          : { status: "error", message: asSentence(loaded.reason) },
      );
    }

    void loadUsage();

    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <Dialog title="Usage" maxWidth={72}>
      <UsageDetails user={user} state={state} />
    </Dialog>
  );
}

/** The rows of the dialog that aren't the list, its frame included. */
const FIXED_ROWS = 19;

/**
 * All but the list always shows. In a small window the list scrolls: rows
 * that don't fit would be drawn over each other.
 */
export function UsageDetails({
  user,
  state,
}: {
  user: AuthSession["user"];
  state: UsageState;
}) {
  const theme = useTheme();
  const { height } = useTerminalDimensions();
  const scrollboxRef = useRef<ScrollBoxRenderable>(null);
  useTuiLayer({
    takesFocus: true,
    onKey: (key) => {
      const step = SCROLL_KEYS[key.name];
      if (step === undefined) {
        return false;
      }
      scrollboxRef.current?.scrollBy(step);
      return true;
    },
  });

  if (state.status === "loading") {
    return (
      <box flexDirection="column">
        <Account user={user} />
        <text fg={theme.textMuted}>Loading credits usage...</text>
      </box>
    );
  }

  if (state.status === "error") {
    return (
      <box flexDirection="column">
        <Account user={user} />
        <text fg={theme.danger}>Could not load credits usage.</text>
        <text fg={theme.textSecondary} wrapMode="word">
          {state.message}
        </text>
      </box>
    );
  }

  const { recent, remaining, used, granted } = state.usage;
  const listRows =
    recent.models.length === 0
      ? 1
      : recent.models.length + recent.sessions.length + 3;
  const room = Math.max(2, height - FIXED_ROWS);

  return (
    <box flexDirection="column">
      <Account user={user} />
      <UsageLine label="Credits remaining" value={remaining} />
      <UsageLine label="Credits used" value={used} />
      <UsageLine label="Credits granted" value={granted} />
      <scrollbox
        ref={scrollboxRef}
        height={Math.min(listRows, room)}
        marginTop={1}
      >
        <RecentUsage recent={recent} />
      </scrollbox>
      <text fg={theme.textMuted} wrapMode="word" marginTop={1}>
        Run /upgrade to buy more credits. New usage can take a minute to show.
        {listRows > room ? " ↑↓ scroll" : ""}
      </text>
    </box>
  );
}

/**
 * Whose credits these are. One person can have several accounts, also with the
 * same email address, by signing in another way: only the id tells them apart.
 */
function Account({ user }: { user: AuthSession["user"] }) {
  const theme = useTheme();
  if (user === undefined) {
    return null;
  }

  return (
    <box flexDirection="column" paddingBottom={1} flexShrink={0}>
      <text fg={theme.textSecondary} height={1} wrapMode="none">
        {`Account: ${plainLine(user.email ?? user.name ?? "without a name")}`}
      </text>
      <text fg={theme.textMuted} height={1} wrapMode="none">
        {plainLine(user.sub)}
      </text>
    </box>
  );
}

function RecentUsage({ recent }: { recent: Usage["recent"] }) {
  const theme = useTheme();
  if (recent.models.length === 0) {
    return (
      <text fg={theme.textMuted}>
        {`Nothing used in the last ${recent.days} days.`}
      </text>
    );
  }

  return (
    <box flexDirection="column" gap={1}>
      <CostTable
        title={`By model, last ${recent.days} days (${formatCredits(recent.totalCredits)})`}
        rows={recent.models.map(({ label, credits }) => ({
          id: label,
          label,
          credits,
        }))}
      />
      <CostTable
        title="Top sessions"
        rows={recent.sessions.map(({ id, title, credits }) => ({
          id,
          label: plainLine(title ?? "Untitled session"),
          credits,
        }))}
      />
    </box>
  );
}

function CostTable({
  title,
  rows,
}: {
  title: string;
  rows: { id: string; label: string; credits: number }[];
}) {
  const theme = useTheme();

  return (
    <box flexDirection="column">
      <text>
        <strong>{title}</strong>
      </text>
      {rows.map(({ id, label, credits }) => (
        <box key={id} flexDirection="row" gap={2}>
          <box flexGrow={1} flexShrink={1} height={1} overflow="hidden">
            <text fg={theme.textSecondary} wrapMode="none">
              {label.replaceAll("\n", " ")}
            </text>
          </box>
          <text fg={theme.text} flexShrink={0}>
            {formatCredits(credits)}
          </text>
        </box>
      ))}
    </box>
  );
}

function UsageLine({ label, value }: { label: string; value: number }) {
  const theme = useTheme();

  return (
    <box flexDirection="row" gap={1} flexShrink={0}>
      <box width={19}>
        <text fg={theme.textSecondary}>{label}:</text>
      </box>
      <text fg={theme.text}>{value.toLocaleString()}</text>
    </box>
  );
}
