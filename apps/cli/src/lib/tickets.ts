import type { CommandRun } from "./command-files";
import type { TurnAgent } from "./turn-agent";

/**
 * What the home screen hands to the chat that it opens. Kept in memory: what
 * the route carries is only data, and the user said yes to these. The route
 * has the ticket, so that nothing gets into another chat than the one it was
 * for.
 */
function createTickets<Kept>() {
  let pending: { ticket: string; kept: Kept } | null = null;
  return {
    /** Gives the ticket to take it with. The one before is dropped. */
    keep(kept: Kept): string {
      const ticket = crypto.randomUUID();
      pending = { ticket, kept };
      return ticket;
    },
    /** Gives it once, and only for its ticket. */
    take(ticket: string | undefined): Kept | null {
      if (pending === null || pending.ticket !== ticket) {
        return null;
      }
      const { kept } = pending;
      pending = null;
      return kept;
    },
  };
}

/** A command that runs others first, which needs a Session. */
export const pendingCommand = createTickets<CommandRun>();

/** The agent that the first message is for. */
export const pendingAgent = createTickets<TurnAgent>();
