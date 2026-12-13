import type { InferResponseType } from "hono/client";
import { formatCredits } from "newcode-ai";
import { useEffect, useState } from "react";
import { client } from "../lib/client";
import { useTheme } from "../lib/theme";
import { Dialog } from "./dialog";

type UsageState =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "success"; usage: Usage };

type Usage = InferResponseType<typeof client.payments.usage.$get, 200>;

export function UsageDialog() {
  const theme = useTheme();
  const [state, setState] = useState<UsageState>({ status: "loading" });

  useEffect(() => {
    let cancelled = false;

    async function loadUsage() {
      try {
        const res = await client.payments.usage.$get();
        if (cancelled) return;

        if (res.status === 401) {
          setState({
            status: "error",
            message: "Sign in with /login before viewing usage.",
          });
          return;
        }

        if (!res.ok) {
          setState({
            status: "error",
            message: getUsageFailureDescription(res.status),
          });
          return;
        }

        const usage = await res.json();
        if (cancelled) return;
        setState({ status: "success", usage });
      } catch (error) {
        if (cancelled) return;
        setState({
          status: "error",
          message: `Could not load usage: ${getErrorMessage(error)}`,
        });
      }
    }

    void loadUsage();

    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <Dialog title="Usage" maxWidth={72}>
      {state.status === "loading" ? (
        <text fg={theme.textMuted}>Loading credits usage...</text>
      ) : null}

      {state.status === "error" ? (
        <box flexDirection="column" gap={1}>
          <text fg={theme.danger}>Could not load credits usage.</text>
          <text fg={theme.textSecondary} wrapMode="word">
            {state.message}
          </text>
          <text fg={theme.textMuted}>Run /upgrade to buy more credits.</text>
        </box>
      ) : null}

      {state.status === "success" ? (
        <box flexDirection="column" gap={1}>
          <UsageLine label="Credits remaining" value={state.usage.remaining} />
          <UsageLine label="Credits used" value={state.usage.used} />
          <UsageLine label="Credits granted" value={state.usage.granted} />

          <RecentUsage recent={state.usage.recent} />

          <box flexDirection="column" paddingTop={1} gap={1}>
            <text fg={theme.textMuted} wrapMode="word">
              Usage can take a moment to update after checkout or generation.
            </text>
            <text fg={theme.textMuted}>Run /upgrade to buy more credits.</text>
          </box>
        </box>
      ) : null}
    </Dialog>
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
    <box flexDirection="column" paddingTop={1} gap={1}>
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
          label: title ?? "Untitled session",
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
    <box flexDirection="row" gap={1}>
      <box width={19}>
        <text fg={theme.textSecondary}>{label}:</text>
      </box>
      <text fg={theme.text}>{value.toLocaleString()}</text>
    </box>
  );
}

function getUsageFailureDescription(status: number) {
  if (status >= 500) {
    return "Payment service unavailable. Check the server logs and payment environment variables.";
  }

  return `The server returned HTTP ${status}. Try again or check the server logs.`;
}

function getErrorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}
