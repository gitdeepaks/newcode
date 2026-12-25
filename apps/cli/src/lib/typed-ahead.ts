/**
 * What the user types on the home screen while a chat opens. The chat's prompt
 * takes it when it is there: the home screen's is gone by then, and what the
 * route carries is fixed before that, so it would miss the last keys.
 */
export const typedAhead = createTypedAhead();

function createTypedAhead() {
  let text = "";
  return {
    keep(typed: string) {
      text = typed;
    },
    /** Gives the text once. */
    take(): string {
      const taken = text;
      text = "";
      return taken;
    },
  };
}
