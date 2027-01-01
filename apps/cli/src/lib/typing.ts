/** A shorter gap between two keys is one text. */
const PAUSE_MS = 600;

/**
 * Whether the user is in the middle of typing in the prompt. A question of the
 * agent can open there and then, and the next keys are not an answer to it.
 */
export const typing = createTyping();

function createTyping() {
  let lastKeyAt = Number.NEGATIVE_INFINITY;
  return {
    /** A key of the text. */
    note() {
      lastKeyAt = performance.now();
    },
    /** The text was sent, so the next key is for something else. */
    end() {
      lastKeyAt = Number.NEGATIVE_INFINITY;
    },
    isGoingOn(): boolean {
      return performance.now() - lastKeyAt < PAUSE_MS;
    },
  };
}
