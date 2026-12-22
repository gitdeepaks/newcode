/**
 * How long the key has to be quiet before a second press deletes. A held key
 * repeats faster than this, so it never gets there.
 */
const QUIET_MS = 250;

/**
 * A key pressed twice to delete something: the first press warns, the second
 * deletes. Holding it deletes nothing. Most terminals send a held key as so
 * many presses, with nothing to tell them apart but how fast they come, so
 * the second press deletes only once no other has followed it.
 */
export function createDeleteKey({
  remove,
  onArmedChange,
  quietMs = QUIET_MS,
}: {
  remove: (id: string) => Promise<unknown>;
  /** Told what the next press deletes, to warn of it; null for nothing. */
  onArmedChange: (id: string | null) => void;
  quietMs?: number;
}) {
  let armed: string | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let removing = false;
  /** The key is held: its presses don't count until it was let go. */
  let held = false;
  let lastPressAt = Number.NEGATIVE_INFINITY;

  function arm(id: string | null) {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    if (armed !== id) {
      armed = id;
      onArmedChange(id);
    }
  }

  async function removeNow(id: string) {
    arm(null);
    removing = true;
    try {
      await remove(id);
    } finally {
      removing = false;
    }
  }

  return {
    /** The key was pressed on `id`; `repeated` if the terminal says it's held. */
    press(id: string, { repeated = false }: { repeated?: boolean } = {}) {
      const sinceLast = performance.now() - lastPressAt;
      lastPressAt = performance.now();
      if (sinceLast >= quietMs) {
        held = false;
      }
      if (removing || repeated || held) {
        return;
      }
      if (timer !== null) {
        held = true;
        arm(null);
      } else if (armed === id) {
        timer = setTimeout(() => void removeNow(id), quietMs);
      } else {
        arm(id);
      }
    },
    /** `id` is the one highlighted now: a warning about another is over. */
    moveTo(id: string) {
      if (armed !== id) {
        arm(null);
      }
    },
    /** Deletes nothing any more. */
    dispose() {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
    },
  };
}
