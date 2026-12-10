/**
 * Our retry policy for provider calls (C3). The SDK's own retries stay off
 * (`maxRetries: 0`): a 429's retry-after is often about 100 s, and the SDK
 * would block the turn for minutes. This wrapper sees each response's status
 * and headers before any chunk streams, so it retries only what fails
 * fast. An error after streaming starts is never retried.
 */
export const RETRY_POLICY = {
  /** Retries after a 5xx or 529 overloaded. */
  maxServerErrorRetries: 3,
  /** Wait before each server-error retry, plus up to {@link maxJitter}. */
  backoffMs: [500, 1_000, 2_000],
  maxJitter: 0.25,
  /** Retries after a 429, and only when retry-after fits the budget. */
  maxRateLimitRetries: 1,
  /** Total waiting a request may do across all its retries. */
  maxTotalWaitMs: 10_000,
};

/** Time and randomness the policy uses; tests pass a fake clock. */
export type RetryClock = {
  sleep: (ms: number, signal?: AbortSignal | null) => Promise<void>;
  random: () => number;
};

export const systemClock: RetryClock = {
  sleep: sleepUnlessAborted,
  random: Math.random,
};

type FetchArgs = Parameters<typeof globalThis.fetch>;

/** `baseFetch`, retried per {@link RETRY_POLICY}. */
export function createRetryingFetch(
  baseFetch: typeof globalThis.fetch,
  clock: RetryClock = systemClock,
): typeof globalThis.fetch {
  async function retryingFetch(input: FetchArgs[0], init?: FetchArgs[1]) {
    const state = { waitedMs: 0, serverErrorRetries: 0, rateLimitRetries: 0 };
    for (;;) {
      const response = await baseFetch(input, init);
      const delayMs = retryDelayMs(response, state, clock.random);
      if (delayMs === null) {
        return response;
      }
      await response.body?.cancel();
      await clock.sleep(delayMs, init?.signal);
      state.waitedMs += delayMs;
      if (response.status === 429) {
        state.rateLimitRetries += 1;
      } else {
        state.serverErrorRetries += 1;
      }
    }
  }
  return Object.assign(retryingFetch, { preconnect: baseFetch.preconnect });
}

/** Seconds from a `retry-after` header; null if absent or a date. */
export function retryAfterSeconds(
  headers: Headers | Record<string, string> | undefined,
): number | null {
  const value =
    headers instanceof Headers
      ? headers.get("retry-after")
      : headers?.["retry-after"];
  if (value === undefined || value === null || value.trim() === "") {
    return null;
  }
  const seconds = Number(value);
  return Number.isFinite(seconds) && seconds >= 0 ? seconds : null;
}

function retryDelayMs(
  response: Response,
  state: {
    waitedMs: number;
    serverErrorRetries: number;
    rateLimitRetries: number;
  },
  random: () => number,
): number | null {
  const fits = (ms: number) =>
    state.waitedMs + ms <= RETRY_POLICY.maxTotalWaitMs ? ms : null;

  if (response.status === 429) {
    const seconds = retryAfterSeconds(response.headers);
    if (
      seconds === null ||
      state.rateLimitRetries >= RETRY_POLICY.maxRateLimitRetries
    ) {
      return null;
    }
    return fits(seconds * 1_000);
  }

  if (response.status >= 500) {
    const backoff = RETRY_POLICY.backoffMs[state.serverErrorRetries];
    if (
      backoff === undefined ||
      state.serverErrorRetries >= RETRY_POLICY.maxServerErrorRetries
    ) {
      return null;
    }
    return fits(backoff * (1 + random() * RETRY_POLICY.maxJitter));
  }

  return null;
}

function sleepUnlessAborted(
  ms: number,
  signal?: AbortSignal | null,
): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason);
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    function onAbort() {
      clearTimeout(timer);
      reject(signal?.reason);
    }
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}
