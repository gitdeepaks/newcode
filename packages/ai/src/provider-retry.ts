/**
 * Our retry policy for provider calls (C3). The SDK's own retries stay off
 * (`maxRetries: 0`): a 429's retry-after is often about 100 s, and the SDK
 * would block the turn for minutes. This wrapper sees each response's status,
 * headers and first chunk before anything streams to the user, so it retries
 * only what fails fast. An error after streaming starts is never retried.
 */
export const RETRY_POLICY = {
  /** Retries after a 5xx, a 529 overloaded or a connection error. */
  maxServerErrorRetries: 3,
  /** Wait before each such retry, plus up to {@link maxJitter}. */
  backoffMs: [500, 1_000, 2_000],
  maxJitter: 0.25,
  /** Retries after a 429, and only when retry-after fits the budget. */
  maxRateLimitRetries: 1,
  /** Total waiting a request may do across all its retries. */
  maxTotalWaitMs: 10_000,
};

/**
 * How long a provider may stay silent. A request that runs into a limit
 * fails rather than retries: the user has already waited long enough.
 */
export type ProviderTimeouts = {
  /** Until the first byte of the reply's body. */
  firstByteMs: number;
  /** Between two chunks of an open stream. */
  idleMs: number;
};

/** Time and randomness the policy uses; tests pass a fake clock. */
export type RetryClock = {
  sleep: (ms: number, signal?: AbortSignal | null) => Promise<void>;
  random: () => number;
  /** Calls `onFire` after `ms` unless the returned function runs first. */
  startTimer: (ms: number, onFire: () => void) => () => void;
};

export const systemClock: RetryClock = {
  sleep: sleepUnlessAborted,
  random: Math.random,
  startTimer: (ms, onFire) => {
    const timer = setTimeout(onFire, ms);
    return () => clearTimeout(timer);
  },
};

/** The provider sent nothing for longer than {@link ProviderTimeouts}. */
export class ProviderTimeoutError extends Error {
  override name = "ProviderTimeoutError";
}

/** The connection to the provider could not be made, or broke. */
export class ProviderConnectionError extends Error {
  override name = "ProviderConnectionError";
}

type FetchArgs = Parameters<typeof globalThis.fetch>;

/** `baseFetch`, retried per {@link RETRY_POLICY} and limited by `timeouts`. */
export function createRetryingFetch(
  baseFetch: typeof globalThis.fetch,
  {
    timeouts,
    clock = systemClock,
  }: { timeouts: ProviderTimeouts; clock?: RetryClock },
): typeof globalThis.fetch {
  async function retryingFetch(input: FetchArgs[0], init?: FetchArgs[1]) {
    const state = { waitedMs: 0, serverErrorRetries: 0, rateLimitRetries: 0 };
    for (;;) {
      const attempt = await attemptRequest(baseFetch, input, init, {
        timeouts,
        clock,
      });
      const delayMs = retryDelayMs(attempt, state, clock.random);
      if (delayMs === null) {
        if (attempt.ok) {
          return attempt.response;
        }
        throw attempt.error;
      }
      const rateLimited = attempt.ok && attempt.response.status === 429;
      if (attempt.ok) {
        await attempt.response.body?.cancel();
      }
      await clock.sleep(delayMs, init?.signal);
      state.waitedMs += delayMs;
      if (rateLimited) {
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

type Attempt =
  | { ok: true; response: Response }
  /** Never got a first byte. Our timeouts and the caller's abort included. */
  | { ok: false; error: unknown };

/**
 * One request, up to the first chunk of its body. The response replays that
 * chunk, then streams the rest under the idle limit.
 */
async function attemptRequest(
  baseFetch: typeof globalThis.fetch,
  input: FetchArgs[0],
  init: FetchArgs[1],
  { timeouts, clock }: { timeouts: ProviderTimeouts; clock: RetryClock },
): Promise<Attempt> {
  const silence = new AbortController();
  const callerSignal = init?.signal;
  const signal = callerSignal
    ? AbortSignal.any([callerSignal, silence.signal])
    : silence.signal;

  /** `operation`, or a timeout error if it takes longer than `ms`. */
  async function withLimit<T>(ms: number, operation: Promise<T>): Promise<T> {
    const stopTimer = clock.startTimer(ms, () => {
      silence.abort(
        new ProviderTimeoutError(
          `The model provider sent nothing for ${Math.round(ms / 1_000)} s`,
        ),
      );
    });
    try {
      return await unlessAborted(signal, operation);
    } catch (error) {
      throw signal.aborted ? signal.reason : connectionError(error);
    } finally {
      stopTimer();
    }
  }

  async function openBody() {
    const response = await baseFetch(input, { ...init, signal });
    const reader = response.body?.getReader();
    return reader === undefined
      ? { response, body: null }
      : { response, body: { reader, first: await reader.read() } };
  }

  try {
    const { response, body } = await withLimit(
      timeouts.firstByteMs,
      openBody(),
    );
    if (body === null) {
      return { ok: true, response };
    }
    const { reader, first } = body;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        if (first.done) {
          controller.close();
        } else {
          controller.enqueue(first.value);
        }
      },
      async pull(controller) {
        const next = await withLimit(timeouts.idleMs, reader.read());
        if (next.done) {
          controller.close();
        } else {
          controller.enqueue(next.value);
        }
      },
      cancel: (reason) => reader.cancel(reason),
    });
    return {
      ok: true,
      response: new Response(stream, {
        status: response.status,
        statusText: response.statusText,
        headers: response.headers,
      }),
    };
  } catch (error) {
    return { ok: false, error };
  }
}

function connectionError(cause: unknown): ProviderConnectionError {
  const detail = cause instanceof Error ? cause.message : String(cause);
  return new ProviderConnectionError(
    `The connection to the model provider failed: ${detail}`,
    { cause },
  );
}

/** `operation`, or a rejection as soon as `signal` aborts. */
function unlessAborted<T>(
  signal: AbortSignal,
  operation: Promise<T>,
): Promise<T> {
  return new Promise((resolve, reject) => {
    function settle(done: () => void) {
      signal.removeEventListener("abort", onAbort);
      done();
    }
    function onAbort() {
      settle(() => reject(signal.reason));
    }
    signal.addEventListener("abort", onAbort, { once: true });
    operation.then(
      (value) => settle(() => resolve(value)),
      (error) => settle(() => reject(error)),
    );
    if (signal.aborted) {
      onAbort();
    }
  });
}

function retryDelayMs(
  attempt: Attempt,
  state: {
    waitedMs: number;
    serverErrorRetries: number;
    rateLimitRetries: number;
  },
  random: () => number,
): number | null {
  const fits = (ms: number) =>
    state.waitedMs + ms <= RETRY_POLICY.maxTotalWaitMs ? ms : null;

  if (attempt.ok && attempt.response.status === 429) {
    const seconds = retryAfterSeconds(attempt.response.headers);
    if (
      seconds === null ||
      state.rateLimitRetries >= RETRY_POLICY.maxRateLimitRetries
    ) {
      return null;
    }
    return fits(seconds * 1_000);
  }

  const retryable = attempt.ok
    ? attempt.response.status >= 500
    : attempt.error instanceof ProviderConnectionError;
  if (retryable) {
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
