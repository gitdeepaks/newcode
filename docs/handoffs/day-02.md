# Day 2 handoff: agent loop (C1 C2 C3 C4 C9)

Written 2026-12-10, end of Day 2. Claims below were true at commit `52a6c5f`
on `sprint/d2-agent-loop` (plus this docs commit); re-check them before
relying on them.

## State

- Branch `sprint/d2-agent-loop`, built on `fix/eval-cache-pricing` (PR #10,
  still open). Merge #10 first; this PR then shows only the Day 2 commits.
- `bun run verify` passes (tests, lint, both builds).
- Commits, in the plan's order:
  - `4cc1f7f` feat(ai): model limits and honest provider routing
  - `1d6f96b` feat(ai): token-budgeted context builder
  - `65a047c` feat(ai): anthropic prompt caching
  - `52a6c5f` feat(server): typed chat errors and retries
- All five "Must ship" items landed:
  1. **Registry (C4).** Each model has `apiModelId`, `limits
     {contextTokens, maxOutputTokens}`, `capabilities {reasoning, vision,
     promptCache}` and `defaultReasoningEffort`, typed per provider (a Zod
     discriminated union). No model was dropped: the OpenAI account serves
     every listed id, so the alias to `gpt-5.1` is gone. OpenAI prices were
     corrected from the docs (they only feed eval costs). A test guards
     `apiModelId.startsWith(id)`.
  2. **`buildModelContext` (C1)** in `packages/ai/src/context/`. Budget is
     `min(120k, 80% of context minus max output)`. Over budget it prunes,
     in order: tool outputs before the current turn (to `[output pruned]`),
     current-turn outputs beyond the newest 40k tokens, then whole earlier
     turns (the first user message always stays). The prune target is
     quantized so the pruned prefix stays stable and Anthropic's cache keeps
     hitting. `slice(-12)` and `pruneAgentContext` are gone; the chat route
     and the eval runner both call it.
  3. **Output limits and reasoning (C2, C9).** `maxOutputTokens` comes from
     the registry (the 1,024 cap and its wrong ITPM comment are gone). Sonnet
     sends `thinking: {type: "adaptive"}` with `effort: high`; OpenAI models
     send `reasoningEffort`; Haiku 4.5 sends neither.
  4. **Prompt caching.** For `capabilities.promptCache` models, the system
     prompt and the last message of every step carry
     `cacheControl: ephemeral`. Tested on the wire with a scripted fake
     provider (`packages/ai/src/testing/fake-provider.ts`).
  5. **Retries and `ChatError` (C3).** SDK `maxRetries: 0`; a fetch wrapper
     (`provider-retry.ts`) retries 5xx/529 up to 3 times (0.5/1/2 s plus up
     to 25% jitter), a 429 once if `retry-after` fits, never other 4xx, at
     most 10 s of waiting. `toChatError` maps failures to the shared Zod
     union. The chat route reads up to the first content chunk: an error
     there is a JSON `ChatError` with a status (429/503/400/502/500); later
     errors carry the same JSON in the stream. The CLI toasts per kind.

## Checks run

- **Retry table** (`provider-retry.test.ts`): the plan's five rows with
  literal attempts, waits and outcomes, plus 429-once, 429 without
  `retry-after`, and the 10 s budget.
- **Acceptance (scripted):** a 20-tool-call fake-model task still sends the
  original request on the 21st call (`build-model-context.test.ts`).
- **Live routing:** one request per registry model through
  `createCodingAgent`; each provider reported serving the model asked for
  (`gpt-5.5-2026-04-23`, `claude-sonnet-4-6`, `claude-haiku-4-5-20251001`,
  …). Sonnet's first request wrote 2,028 cache tokens.
- **Manual acceptance on Sonnet**, through the real local server with the
  CLI's own `Chat` transport and tool runner: "add a Usage section to
  README.md and a JSDoc line to each of the three files in src/" finished
  with no error, and all four files were correct. A short task showed a
  reasoning part, a tool call and a final answer in one turn, so thinking
  blocks round-trip through the client tool loop.
- **Typed error live:** a server with an invalid Anthropic key answered
  `502 {"kind":"auth","message":"invalid x-api-key"}`, and the CLI's chat
  surfaced the same JSON.
- **OpenAI reasoning with tools:** `fix-failing-test` on `gpt-5.4` passed
  (6 requests, 7 tool calls, $0.03; not recorded).
- **Sonnet checkpoint** (`docs/results.md`): **5/5, $0.31, 2m 44s**, against
  3/5 and $0.79 at Day 1.5. `long-file` (7 requests) and `shapes-perimeter`
  (13 requests) flipped to pass. Uncached input fell to 48 tokens of 187,639:
  cache reads cover everything after the first request.

## Not checked

- The OpenTUI screen itself was not driven (no tmux on this machine); the
  toast change is a small swap from a string to `describeChatError`, typed
  and unit-tested, but nobody has seen it rendered.
- A real 429, 529 or context overflow; these are covered only by the fake
  provider.

## Notes

- `toUIMessageStream<CodingAgentUIMessage>` in the route removed the old
  `as CodingAgentUIMessage` cast in `onFinish`.
- A pre-stream error drains the rest of the stream in the background, so
  `onFinish` still runs (and still bills 1 credit unless aborted, as before).
  Whether a failed turn should cost a credit is open.
- `ChatError.auth` maps to HTTP 502: it is the server's provider key that
  failed, not the user's login, so the CLI must not treat it as signed out.

## Next

- Merge PR #10, then this PR; mark Day 2 complete in `docs/next_level.md`.
- Day 3 per the plan. Compaction stays Day 4.
