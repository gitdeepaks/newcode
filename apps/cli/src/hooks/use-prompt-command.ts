import { useRenderer } from "@opentui/react";
import { DEFAULT_MODE, INIT_MODE, INIT_PROMPT } from "newcode-ai";
import { createElement } from "react";
import { useNavigate } from "react-router";
import { useDialog } from "../components/dialog";
import { HelpDialog } from "../components/help-dialog";
import { ModelDialog } from "../components/model-dialog";
import { PermissionsDialog } from "../components/permissions-dialog";
import { SessionDialog } from "../components/session-dialog";
import { SignInDialog } from "../components/sign-in-dialog";
import { ThemeListDialog } from "../components/theme-list-dialog";
import { toast } from "../components/toast";
import { UsageDialog } from "../components/usage-dialog";
import { logoutAuthSession, startSignIn } from "../lib/auth/oauth";
import { auth } from "../lib/auth/user-auth";
import { client } from "../lib/client";
import { asSentence } from "../lib/failure";
import { load } from "../lib/load";
import { useModelSelection } from "../lib/model-selection";
import { openInBrowser } from "../lib/open-in-browser";
import {
  isSessionCommand,
  type PromptCommandInvocation,
} from "../lib/prompt-commands";
import type { ChatLocationState } from "../routes/state";
import { useStartSession } from "./use-start-session";

/** Only the newest one about signing in is shown. */
const SIGN_IN_TOAST = "sign-in";

export function usePromptCommand(sessionId: string | null = null) {
  const navigate = useNavigate();
  const renderer = useRenderer();
  const { closeDialog, openDialog } = useDialog();
  const { modelId, setModelId } = useModelSelection();
  const startSession = useStartSession();

  async function login() {
    try {
      const attempt = await startSignIn();
      let isClosed = false;
      // It would lie over the address.
      toast.dismiss(SIGN_IN_TOAST);
      openDialog({
        title: "Sign in",
        content: createElement(SignInDialog, {
          address: attempt.address,
          onAddress: attempt.finishWith,
          onClose: () => {
            isClosed = true;
            attempt.cancel();
          },
        }),
      });
      const result = await attempt.result;
      if (!isClosed) {
        closeDialog();
      }
      if (result.status === "cancelled") {
        toast.info("Sign-in was cancelled", {
          id: SIGN_IN_TOAST,
          description: "No account was connected. Run /login to try again.",
          duration: 6000,
        });
        return;
      }

      switch (result.status) {
        case "success":
          auth.set(result.session);
          toast.success("You are signed in", {
            id: SIGN_IN_TOAST,
            description: getSignedInDescription(
              result.session.user?.email ?? result.session.user?.name,
            ),
            duration: 6000,
          });
          return;
        case "timeout":
          toast.warning("Sign-in timed out", {
            id: SIGN_IN_TOAST,
            description:
              "The browser did not finish in time. Run /login to try again.",
            duration: 7000,
          });
          return;
        case "error":
          toast.error("Could not complete sign-in", {
            id: SIGN_IN_TOAST,
            description: `The sign-in server says: ${result.error.message}. Run /login to try again.`,
            duration: 9000,
          });
          return;
      }
    } catch (error) {
      toast.error("Could not start sign-in", {
        id: SIGN_IN_TOAST,
        description: `${getErrorMessage(error)} Is another newcode signing in?`,
        duration: 9000,
      });
    }
  }

  async function logout() {
    const session = auth.stored();
    // First here: the sign-in server can take its time, or not answer.
    auth.clear();
    const result = await logoutAuthSession(session);

    if (result.status === "local-only") {
      toast.warning("Signed out on this computer", {
        description:
          "The login is removed here. The sign-in server didn't confirm that it ended it too, so there it may stay valid for a while.",
        duration: 8000,
      });
      return;
    }

    toast.success("Signed out", {
      description: "Your login was removed from this computer.",
      duration: 6000,
    });
  }

  async function upgrade() {
    const checkout = await load(
      (options) => client.payments.checkout.$post({ json: {} }, options),
      async (res) => (res.status === 200 ? (await res.json()).url : null),
      { 500: "the server can't take payments right now. You paid nothing." },
    );
    if (!checkout.ok) {
      toast.error("Could not start checkout", {
        description: asSentence(checkout.reason),
        duration: 9000,
      });
      return;
    }
    try {
      await openInBrowser(checkout.value);
      toast.success("Checkout opened", {
        description:
          "Complete the Polar checkout in your browser, then run /usage to refresh your balance.",
        duration: 8000,
      });
    } catch {
      toast.error("Could not open your browser", {
        description: `Open this address yourself: ${checkout.value}`,
        duration: 10_000,
      });
    }
  }

  return (command: PromptCommandInvocation) => {
    if (isSessionCommand(command.name)) {
      // The chat screen handles these itself; elsewhere there is no session.
      toast.info("No open session", {
        description: `Run ${command.name} inside a session.`,
      });
      return;
    }
    switch (command.name) {
      case "/exit":
        setTimeout(() => renderer.destroy(), 0);
        return;
      case "/new":
        navigate("/", { replace: true });
        return;
      case "/init":
        // A fresh session, so the request isn't mixed into another task.
        void startSession({ prompt: INIT_PROMPT, mode: INIT_MODE });
        return;
      case "/help":
        openDialog({ title: "Help", content: createElement(HelpDialog) });
        return;
      case "/permissions":
        openDialog({
          title: "Permissions",
          content: createElement(PermissionsDialog, { sessionId }),
        });
        return;
      case "/sessions":
        openDialog({
          title: "Sessions",
          content: createElement(SessionDialog, {
            openSessionId: sessionId,
            onOpenSessionDeleted: () => {
              closeDialog();
              navigate("/", { replace: true });
            },
            onSessionSelect: (id: string) => {
              const state: ChatLocationState = {
                prompt: "",
                mode: DEFAULT_MODE,
              };
              closeDialog();
              navigate(`/sessions/${id}`, { state });
            },
          }),
        });
        return;
      case "/theme":
        openDialog({
          title: "Theme",
          content: createElement(ThemeListDialog, {
            onThemeSelect: closeDialog,
          }),
        });
        return;
      case "/model":
        openDialog({
          title: "Model",
          content: createElement(ModelDialog, {
            activeModelId: modelId,
            onSelect: setModelId,
            onClose: closeDialog,
          }),
        });
        return;
      case "/login":
        void login();
        return;
      case "/logout":
        void logout();
        return;
      case "/upgrade":
        void upgrade();
        return;
      case "/usage":
        openDialog({
          title: "Usage",
          content: createElement(UsageDialog),
        });
        return;
    }
  };
}

function getSignedInDescription(identity: string | undefined) {
  return identity
    ? `Connected as ${identity}.`
    : "Your Clerk session is ready.";
}

function getErrorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}
