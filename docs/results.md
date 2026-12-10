# Eval results

Measured results of the eval harness in `evals/` (see `evals/README.md`).
Each section is one `bun run eval` invocation, appended by the harness; do not
edit past sections.

- **Passed**: tasks whose own test command exited 0.
- **Uncached input**: input tokens billed at the full rate. Anthropic's
  default ITPM limit counts only these.
- **Cost**: uncached input at the input price, cache reads and cache writes at
  the model's cache prices (Anthropic: 0.1x and 1.25x input), and output.
- **429s**: rate-limited attempts. The harness waits for `retry-after` and
  retries (up to 4 attempts per request); the product fails the turn instead.
- **`length` stops**: model calls that hit the output-token limit.
- **Input / output remaining**: Anthropic's
  `anthropic-ratelimit-input-tokens-remaining` and
  `anthropic-ratelimit-output-tokens-remaining` response headers.

**Recomputed costs (2026-12-10).** The two `74cc4fc` sections first reported
cache reads at the full input price and left cache writes out, giving $1.40
for each Sonnet row. Their costs were recomputed from the recorded token counts
(cache writes = input − uncached input − cache read): Sonnet $0.79 at 1,024 and
$0.80 at 128,000; Haiku stays $0.62 (no cache use). Token counts are unchanged.

## 2026-12-10 · `74cc4fc`

Command: `bun run eval --model claude-sonnet-4-6 --model claude-haiku-4-5`

| Model | Max output | Passed | Input tokens | Uncached input | Output tokens | Cost (USD) | Wall time | 429s | `length` stops |
| ----- | ---------- | ------ | ------------ | -------------- | ------------- | ---------- | --------- | ---- | -------------- |
| claude-sonnet-4-6 | 1,024 | 3/5 (60%) | 382,591 | 149,824 | 17,472 | $0.79 | 4m 28s | 0 | 1 |
| claude-haiku-4-5 | 1,024 | 2/5 (40%) | 444,366 | 444,366 | 36,062 | $0.62 | 12m 48s | 0 | 22 |

<details><summary>claude-sonnet-4-6, max output 1,024: tasks and per-request data</summary>

| Task | Passed | Requests (model calls) | Tool calls (failed) | 429s | Wall time | Error |
| ---- | ------ | ---------------------- | ------------------- | ---- | --------- | ----- |
| config-question | yes | 3 (3) | 7 (0) | 0 | 9.0s |  |
| fix-failing-test | yes | 19 (19) | 29 (0) | 0 | 48.3s |  |
| long-file | no | 20 (20) | 43 (0) | 0 | 36.4s | request_limit: stopped after 20 model requests |
| rename-across-files | yes | 22 (22) | 39 (6) | 0 | 56.4s |  |
| shapes-perimeter | no | 50 (50) | 202 (0) | 0 | 1m 57s | request_limit: stopped after 50 model requests |

| Task | Request | Step | Attempt | Outcome | Finish | Input | Uncached input | Cache read | Output | Input remaining | Output remaining | Time | Tool calls (✗ failed) |
| ---- | ------- | ---- | ------- | ------- | ------ | ----- | -------------- | ---------- | ------ | --------------- | ---------------- | ---- | --------------------- |
| config-question | 1 | 1 | 1 | ok | tool-calls | 2,070 | 2,070 | 0 | 107 | 9,999,000 | 2,000,000 | 2.6s | glob, git_status |
| config-question | 2 | 1 | 1 | ok | tool-calls | 2,321 | 2,321 | 0 | 223 | 9,999,000 | 2,000,000 | 2.6s | read_file, read_file, read_file, read_file, read_file |
| config-question | 3 | 1 | 1 | ok | stop | 2,943 | 2,943 | 0 | 197 | 9,998,000 | 2,000,000 | 3.7s |  |
| fix-failing-test | 1 | 1 | 1 | ok | tool-calls | 2,824 | 727 | 0 | 88 | 9,999,000 | 2,000,000 | 2.1s | list_directory, git_status |
| fix-failing-test | 2 | 1 | 1 | ok | tool-calls | 3,046 | 949 | 2,097 | 91 | 10,000,000 | 2,000,000 | 1.6s | list_directory, read_file |
| fix-failing-test | 3 | 1 | 1 | ok | tool-calls | 3,112 | 1,015 | 2,097 | 101 | 10,000,000 | 2,000,000 | 1.6s | read_file, read_file |
| fix-failing-test | 4 | 1 | 1 | ok | tool-calls | 3,267 | 1,170 | 2,097 | 352 | 10,000,000 | 2,000,000 | 10.7s | write_file |
| fix-failing-test | 5 | 1 | 1 | ok | tool-calls | 3,211 | 1,114 | 2,097 | 67 | 10,000,000 | 2,000,000 | 1.5s | bash |
| fix-failing-test | 6 | 1 | 1 | ok | tool-calls | 3,131 | 1,034 | 2,097 | 98 | 10,000,000 | 2,000,000 | 2.1s | git_status, list_directory |
| fix-failing-test | 7 | 1 | 1 | ok | tool-calls | 3,226 | 1,129 | 2,097 | 94 | 10,000,000 | 2,000,000 | 1.5s | list_directory, git_diff |
| fix-failing-test | 8 | 1 | 1 | ok | tool-calls | 3,489 | 1,392 | 2,097 | 130 | 10,000,000 | 2,000,000 | 2.4s | read_file, read_file |
| fix-failing-test | 9 | 1 | 1 | ok | tool-calls | 3,560 | 1,463 | 2,097 | 79 | 10,000,000 | 2,000,000 | 2.2s | bash |
| fix-failing-test | 10 | 1 | 1 | ok | tool-calls | 3,206 | 1,109 | 2,097 | 82 | 10,000,000 | 2,000,000 | 2.1s | glob |
| fix-failing-test | 11 | 1 | 1 | ok | tool-calls | 3,178 | 1,081 | 2,097 | 101 | 10,000,000 | 2,000,000 | 1.5s | read_file, read_file |
| fix-failing-test | 12 | 1 | 1 | ok | tool-calls | 3,610 | 1,513 | 2,097 | 57 | 10,000,000 | 2,000,000 | 1.4s | bash |
| fix-failing-test | 13 | 1 | 1 | ok | tool-calls | 3,235 | 1,138 | 2,097 | 77 | 10,000,000 | 2,000,000 | 2.1s | glob |
| fix-failing-test | 14 | 1 | 1 | ok | tool-calls | 3,202 | 1,105 | 2,097 | 101 | 10,000,000 | 2,000,000 | 1.6s | read_file, read_file |
| fix-failing-test | 15 | 1 | 1 | ok | tool-calls | 3,634 | 1,537 | 2,097 | 79 | 10,000,000 | 2,000,000 | 1.4s | bash |
| fix-failing-test | 16 | 1 | 1 | ok | tool-calls | 3,281 | 1,184 | 2,097 | 52 | 10,000,000 | 2,000,000 | 1.1s | list_directory |
| fix-failing-test | 17 | 1 | 1 | ok | tool-calls | 3,217 | 1,120 | 2,097 | 97 | 10,000,000 | 2,000,000 | 1.6s | list_directory, bash |
| fix-failing-test | 18 | 1 | 1 | ok | tool-calls | 3,351 | 1,254 | 2,097 | 141 | 10,000,000 | 2,000,000 | 1.9s | bash, read_file, read_file |
| fix-failing-test | 19 | 1 | 1 | ok | stop | 3,778 | 1,681 | 2,097 | 435 | 10,000,000 | 2,000,000 | 7.7s |  |
| long-file | 1 | 1 | 1 | ok | tool-calls | 2,875 | 778 | 2,097 | 108 | 10,000,000 | 2,000,000 | 2.2s | list_directory, glob |
| long-file | 2 | 1 | 1 | ok | tool-calls | 3,109 | 1,012 | 2,097 | 135 | 10,000,000 | 2,000,000 | 1.9s | read_file, read_file, read_file |
| long-file | 3 | 1 | 1 | ok | tool-calls | 3,293 | 1,196 | 2,097 | 72 | 10,000,000 | 2,000,000 | 2.5s | glob |
| long-file | 4 | 1 | 1 | ok | tool-calls | 2,987 | 890 | 2,097 | 69 | 10,000,000 | 2,000,000 | 1.3s | list_directory |
| long-file | 5 | 1 | 1 | ok | tool-calls | 4,039 | 1,942 | 2,097 | 135 | 9,999,000 | 2,000,000 | 1.9s | read_file, read_file, read_file |
| long-file | 6 | 1 | 1 | ok | tool-calls | 3,309 | 1,212 | 2,097 | 55 | 10,000,000 | 2,000,000 | 1.6s | glob |
| long-file | 7 | 1 | 1 | ok | tool-calls | 2,987 | 890 | 2,097 | 69 | 10,000,000 | 2,000,000 | 1.1s | list_directory |
| long-file | 8 | 1 | 1 | ok | tool-calls | 4,039 | 1,942 | 2,097 | 135 | 9,999,000 | 2,000,000 | 2.0s | read_file, read_file, read_file |
| long-file | 9 | 1 | 1 | ok | tool-calls | 3,309 | 1,212 | 2,097 | 55 | 10,000,000 | 2,000,000 | 1.1s | glob |
| long-file | 10 | 1 | 1 | ok | tool-calls | 2,987 | 890 | 2,097 | 88 | 10,000,000 | 2,000,000 | 1.7s | list_directory, glob |
| long-file | 11 | 1 | 1 | ok | tool-calls | 3,125 | 1,028 | 2,097 | 135 | 10,000,000 | 2,000,000 | 1.9s | read_file, read_file, read_file |
| long-file | 12 | 1 | 1 | ok | tool-calls | 3,309 | 1,212 | 2,097 | 91 | 10,000,000 | 2,000,000 | 1.5s | glob, list_directory |
| long-file | 13 | 1 | 1 | ok | tool-calls | 3,112 | 1,015 | 2,097 | 134 | 10,000,000 | 2,000,000 | 2.0s | read_file, read_file, glob |
| long-file | 14 | 1 | 1 | ok | tool-calls | 3,243 | 1,146 | 2,097 | 128 | 10,000,000 | 2,000,000 | 1.7s | glob, glob, list_directory |
| long-file | 15 | 1 | 1 | ok | tool-calls | 3,185 | 1,088 | 2,097 | 91 | 10,000,000 | 2,000,000 | 1.7s | read_file, list_directory |
| long-file | 16 | 1 | 1 | ok | tool-calls | 3,177 | 1,080 | 2,097 | 135 | 10,000,000 | 2,000,000 | 1.9s | read_file, read_file, glob |
| long-file | 17 | 1 | 1 | ok | tool-calls | 3,244 | 1,147 | 2,097 | 127 | 10,000,000 | 2,000,000 | 1.7s | glob, glob, glob |
| long-file | 18 | 1 | 1 | ok | tool-calls | 3,151 | 1,054 | 2,097 | 91 | 10,000,000 | 2,000,000 | 1.9s | read_file, glob |
| long-file | 19 | 1 | 1 | ok | tool-calls | 3,156 | 1,059 | 2,097 | 94 | 10,000,000 | 2,000,000 | 1.8s | read_file, glob |
| long-file | 20 | 1 | 1 | ok | tool-calls | 3,138 | 1,041 | 2,097 | 111 | 10,000,000 | 2,000,000 | 2.5s | read_file, glob |
| rename-across-files | 1 | 1 | 1 | ok | tool-calls | 2,841 | 744 | 2,097 | 107 | 10,000,000 | 2,000,000 | 2.4s | glob, grep ✗ |
| rename-across-files | 2 | 1 | 1 | ok | tool-calls | 3,076 | 979 | 2,097 | 59 | 10,000,000 | 2,000,000 | 1.2s | bash |
| rename-across-files | 3 | 1 | 1 | ok | tool-calls | 3,265 | 1,168 | 2,097 | 280 | 10,000,000 | 2,000,000 | 3.6s | read_file, read_file, read_file, read_file, read_file, read_file |
| rename-across-files | 4 | 1 | 1 | ok | length | 3,993 | 1,896 | 2,097 | 1,024 | 10,000,000 | 1,999,000 | 10.6s | edit_file ✗, edit_file, edit_file, edit_file, edit_file, edit_file |
| rename-across-files | 5 | 1 | 1 | ok | tool-calls | 4,244 | 2,147 | 2,097 | 74 | 10,000,000 | 2,000,000 | 1.9s | read_file |
| rename-across-files | 6 | 1 | 1 | ok | tool-calls | 3,109 | 1,012 | 2,097 | 84 | 10,000,000 | 2,000,000 | 2.0s | grep ✗ |
| rename-across-files | 7 | 1 | 1 | ok | tool-calls | 3,059 | 962 | 2,097 | 70 | 10,000,000 | 2,000,000 | 1.6s | bash |
| rename-across-files | 8 | 1 | 1 | ok | tool-calls | 3,138 | 1,041 | 2,097 | 84 | 10,000,000 | 2,000,000 | 2.4s | grep ✗ |
| rename-across-files | 9 | 1 | 1 | ok | tool-calls | 3,090 | 993 | 2,097 | 65 | 10,000,000 | 2,000,000 | 1.3s | bash |
| rename-across-files | 10 | 1 | 1 | ok | tool-calls | 3,164 | 1,067 | 2,097 | 55 | 10,000,000 | 2,000,000 | 1.0s | read_file |
| rename-across-files | 11 | 1 | 1 | ok | tool-calls | 3,171 | 1,074 | 2,097 | 119 | 10,000,000 | 2,000,000 | 2.3s | grep ✗, bash |
| rename-across-files | 12 | 1 | 1 | ok | tool-calls | 3,281 | 1,184 | 2,097 | 89 | 10,000,000 | 2,000,000 | 1.3s | bash |
| rename-across-files | 13 | 1 | 1 | ok | tool-calls | 3,201 | 1,104 | 2,097 | 89 | 10,000,000 | 2,000,000 | 1.3s | bash |
| rename-across-files | 14 | 1 | 1 | ok | tool-calls | 3,471 | 1,374 | 2,097 | 82 | 10,000,000 | 2,000,000 | 2.6s | read_file |
| rename-across-files | 15 | 1 | 1 | ok | tool-calls | 3,210 | 1,113 | 2,097 | 82 | 10,000,000 | 2,000,000 | 2.2s | grep ✗ |
| rename-across-files | 16 | 1 | 1 | ok | tool-calls | 3,158 | 1,061 | 2,097 | 70 | 10,000,000 | 2,000,000 | 1.3s | bash |
| rename-across-files | 17 | 1 | 1 | ok | tool-calls | 3,237 | 1,140 | 2,097 | 79 | 10,000,000 | 2,000,000 | 1.7s | bash |
| rename-across-files | 18 | 1 | 1 | ok | tool-calls | 3,516 | 1,419 | 2,097 | 88 | 10,000,000 | 2,000,000 | 2.3s | read_file |
| rename-across-files | 19 | 1 | 1 | ok | tool-calls | 3,271 | 1,174 | 2,097 | 65 | 10,000,000 | 2,000,000 | 2.1s | glob |
| rename-across-files | 20 | 1 | 1 | ok | tool-calls | 3,198 | 1,101 | 2,097 | 299 | 10,000,000 | 2,000,000 | 3.0s | read_file, read_file, read_file, read_file, read_file, read_file, read_file |
| rename-across-files | 21 | 1 | 1 | ok | tool-calls | 4,379 | 2,282 | 2,097 | 224 | 9,999,000 | 2,000,000 | 4.6s | edit_file |
| rename-across-files | 22 | 1 | 1 | ok | stop | 3,298 | 1,201 | 2,097 | 141 | 10,000,000 | 2,000,000 | 3.0s |  |
| shapes-perimeter | 1 | 1 | 1 | ok | tool-calls | 2,907 | 810 | 2,097 | 108 | 10,000,000 | 2,000,000 | 2.7s | list_directory, list_directory |
| shapes-perimeter | 2 | 1 | 1 | ok | tool-calls | 3,212 | 1,115 | 2,097 | 318 | 10,000,000 | 2,000,000 | 3.6s | read_file, read_file, read_file, read_file, read_file, read_file, read_file |
| shapes-perimeter | 3 | 1 | 1 | ok | tool-calls | 3,926 | 1,829 | 2,097 | 134 | 10,000,000 | 2,000,000 | 2.2s | read_file, read_file, list_directory |
| shapes-perimeter | 4 | 1 | 1 | ok | tool-calls | 3,396 | 1,299 | 2,097 | 276 | 10,000,000 | 2,000,000 | 3.1s | read_file, read_file, read_file, read_file, read_file, read_file |
| shapes-perimeter | 5 | 1 | 1 | ok | tool-calls | 3,642 | 1,545 | 2,097 | 130 | 10,000,000 | 2,000,000 | 1.9s | list_directory, list_directory, read_file |
| shapes-perimeter | 6 | 1 | 1 | ok | tool-calls | 3,314 | 1,217 | 2,097 | 318 | 10,000,000 | 2,000,000 | 3.2s | read_file, read_file, read_file, read_file, read_file, read_file, read_file |
| shapes-perimeter | 7 | 1 | 1 | ok | tool-calls | 3,926 | 1,829 | 2,097 | 146 | 10,000,000 | 2,000,000 | 2.1s | read_file, read_file, list_directory |
| shapes-perimeter | 8 | 1 | 1 | ok | tool-calls | 3,407 | 1,310 | 2,097 | 328 | 10,000,000 | 2,000,000 | 3.7s | read_file, read_file, read_file, read_file, read_file, read_file, list_directory |
| shapes-perimeter | 9 | 1 | 1 | ok | tool-calls | 3,756 | 1,659 | 2,097 | 136 | 10,000,000 | 2,000,000 | 1.9s | read_file, read_file, glob |
| shapes-perimeter | 10 | 1 | 1 | ok | tool-calls | 3,491 | 1,394 | 2,097 | 316 | 10,000,000 | 2,000,000 | 3.6s | read_file, read_file, read_file, read_file, read_file, read_file, read_file |
| shapes-perimeter | 11 | 1 | 1 | ok | tool-calls | 3,838 | 1,741 | 2,097 | 90 | 10,000,000 | 2,000,000 | 1.6s | glob, glob |
| shapes-perimeter | 12 | 1 | 1 | ok | tool-calls | 3,130 | 1,033 | 2,097 | 136 | 10,000,000 | 2,000,000 | 1.7s | glob, read_file, read_file |
| shapes-perimeter | 13 | 1 | 1 | ok | tool-calls | 3,491 | 1,394 | 2,097 | 276 | 10,000,000 | 2,000,000 | 2.9s | read_file, read_file, read_file, read_file, read_file, read_file |
| shapes-perimeter | 14 | 1 | 1 | ok | tool-calls | 3,668 | 1,571 | 2,097 | 130 | 10,000,000 | 2,000,000 | 2.0s | list_directory, list_directory, read_file |
| shapes-perimeter | 15 | 1 | 1 | ok | tool-calls | 3,340 | 1,243 | 2,097 | 318 | 10,000,000 | 2,000,000 | 3.2s | read_file, read_file, read_file, read_file, read_file, read_file, read_file |
| shapes-perimeter | 16 | 1 | 1 | ok | tool-calls | 3,952 | 1,855 | 2,097 | 96 | 10,000,000 | 2,000,000 | 1.7s | read_file, read_file |
| shapes-perimeter | 17 | 1 | 1 | ok | tool-calls | 3,252 | 1,155 | 2,097 | 91 | 10,000,000 | 2,000,000 | 1.7s | list_directory, list_directory |
| shapes-perimeter | 18 | 1 | 1 | ok | tool-calls | 3,238 | 1,141 | 2,097 | 357 | 10,000,000 | 2,000,000 | 3.7s | read_file, read_file, read_file, read_file, read_file, read_file, read_file, read_file |
| shapes-perimeter | 19 | 1 | 1 | ok | tool-calls | 4,054 | 1,957 | 2,097 | 57 | 10,000,000 | 2,000,000 | 1.3s | read_file |
| shapes-perimeter | 20 | 1 | 1 | ok | tool-calls | 3,124 | 1,027 | 2,097 | 130 | 10,000,000 | 2,000,000 | 2.0s | list_directory, list_directory, read_file |
| shapes-perimeter | 21 | 1 | 1 | ok | tool-calls | 3,340 | 1,243 | 2,097 | 318 | 10,000,000 | 2,000,000 | 3.1s | read_file, read_file, read_file, read_file, read_file, read_file, read_file |
| shapes-perimeter | 22 | 1 | 1 | ok | tool-calls | 3,952 | 1,855 | 2,097 | 96 | 10,000,000 | 2,000,000 | 1.5s | read_file, read_file |
| shapes-perimeter | 23 | 1 | 1 | ok | tool-calls | 3,252 | 1,155 | 2,097 | 91 | 10,000,000 | 2,000,000 | 2.0s | list_directory, glob |
| shapes-perimeter | 24 | 1 | 1 | ok | tool-calls | 3,226 | 1,129 | 2,097 | 357 | 10,000,000 | 2,000,000 | 3.7s | read_file, read_file, read_file, read_file, read_file, read_file, read_file, read_file |
| shapes-perimeter | 25 | 1 | 1 | ok | tool-calls | 4,054 | 1,957 | 2,097 | 66 | 10,000,000 | 2,000,000 | 1.4s | read_file |
| shapes-perimeter | 26 | 1 | 1 | ok | tool-calls | 3,132 | 1,035 | 2,097 | 90 | 10,000,000 | 2,000,000 | 1.5s | list_directory, glob |
| shapes-perimeter | 27 | 1 | 1 | ok | tool-calls | 3,233 | 1,136 | 2,097 | 355 | 10,000,000 | 2,000,000 | 3.5s | read_file, read_file, read_file, read_file, read_file, read_file, read_file, glob |
| shapes-perimeter | 28 | 1 | 1 | ok | tool-calls | 4,034 | 1,937 | 2,097 | 96 | 10,000,000 | 2,000,000 | 1.4s | read_file, read_file |
| shapes-perimeter | 29 | 1 | 1 | ok | tool-calls | 3,260 | 1,163 | 2,097 | 92 | 10,000,000 | 2,000,000 | 1.5s | glob, glob |
| shapes-perimeter | 30 | 1 | 1 | ok | tool-calls | 3,190 | 1,093 | 2,097 | 318 | 10,000,000 | 2,000,000 | 3.1s | read_file, read_file, read_file, read_file, read_file, read_file, read_file |
| shapes-perimeter | 31 | 1 | 1 | ok | tool-calls | 3,960 | 1,863 | 2,097 | 96 | 10,000,000 | 2,000,000 | 1.4s | read_file, read_file |
| shapes-perimeter | 32 | 1 | 1 | ok | tool-calls | 3,260 | 1,163 | 2,097 | 91 | 10,000,000 | 2,000,000 | 1.6s | list_directory, list_directory |
| shapes-perimeter | 33 | 1 | 1 | ok | tool-calls | 3,246 | 1,149 | 2,097 | 355 | 10,000,000 | 2,000,000 | 4.0s | read_file, read_file, read_file, read_file, read_file, read_file, read_file, glob |
| shapes-perimeter | 34 | 1 | 1 | ok | tool-calls | 4,034 | 1,937 | 2,097 | 96 | 10,000,000 | 2,000,000 | 1.5s | read_file, read_file |
| shapes-perimeter | 35 | 1 | 1 | ok | tool-calls | 3,260 | 1,163 | 2,097 | 91 | 10,000,000 | 2,000,000 | 1.4s | list_directory, list_directory |
| shapes-perimeter | 36 | 1 | 1 | ok | tool-calls | 3,246 | 1,149 | 2,097 | 355 | 10,000,000 | 2,000,000 | 3.9s | read_file, read_file, read_file, read_file, read_file, read_file, read_file, glob |
| shapes-perimeter | 37 | 1 | 1 | ok | tool-calls | 4,034 | 1,937 | 2,097 | 96 | 10,000,000 | 2,000,000 | 1.4s | read_file, read_file |
| shapes-perimeter | 38 | 1 | 1 | ok | tool-calls | 3,260 | 1,163 | 2,097 | 92 | 10,000,000 | 2,000,000 | 1.5s | glob, glob |
| shapes-perimeter | 39 | 1 | 1 | ok | tool-calls | 3,190 | 1,093 | 2,097 | 318 | 10,000,000 | 2,000,000 | 3.7s | read_file, read_file, read_file, read_file, read_file, read_file, read_file |
| shapes-perimeter | 40 | 1 | 1 | ok | tool-calls | 3,960 | 1,863 | 2,097 | 96 | 10,000,000 | 2,000,000 | 1.5s | read_file, read_file |
| shapes-perimeter | 41 | 1 | 1 | ok | tool-calls | 3,260 | 1,163 | 2,097 | 91 | 10,000,000 | 2,000,000 | 1.6s | list_directory, list_directory |
| shapes-perimeter | 42 | 1 | 1 | ok | tool-calls | 3,246 | 1,149 | 2,097 | 357 | 10,000,000 | 2,000,000 | 3.6s | read_file, read_file, read_file, read_file, read_file, read_file, read_file, read_file |
| shapes-perimeter | 43 | 1 | 1 | ok | tool-calls | 4,062 | 1,965 | 2,097 | 57 | 10,000,000 | 2,000,000 | 1.0s | read_file |
| shapes-perimeter | 44 | 1 | 1 | ok | tool-calls | 3,132 | 1,035 | 2,097 | 90 | 10,000,000 | 2,000,000 | 1.6s | list_directory, glob |
| shapes-perimeter | 45 | 1 | 1 | ok | tool-calls | 3,233 | 1,136 | 2,097 | 355 | 10,000,000 | 2,000,000 | 3.5s | read_file, read_file, read_file, read_file, read_file, read_file, read_file, glob |
| shapes-perimeter | 46 | 1 | 1 | ok | tool-calls | 4,034 | 1,937 | 2,097 | 96 | 10,000,000 | 2,000,000 | 1.5s | read_file, read_file |
| shapes-perimeter | 47 | 1 | 1 | ok | tool-calls | 3,260 | 1,163 | 2,097 | 276 | 10,000,000 | 2,000,000 | 3.5s | read_file, read_file, read_file, read_file, read_file, read_file |
| shapes-perimeter | 48 | 1 | 1 | ok | tool-calls | 3,676 | 1,579 | 2,097 | 88 | 10,000,000 | 2,000,000 | 1.4s | list_directory, list_directory |
| shapes-perimeter | 49 | 1 | 1 | ok | tool-calls | 3,205 | 1,108 | 2,097 | 94 | 10,000,000 | 2,000,000 | 1.5s | list_directory, read_file |
| shapes-perimeter | 50 | 1 | 1 | ok | tool-calls | 3,260 | 1,163 | 2,097 | 276 | 10,000,000 | 2,000,000 | 3.3s | read_file, read_file, read_file, read_file, read_file, read_file |

</details>

<details><summary>claude-haiku-4-5, max output 1,024: tasks and per-request data</summary>

| Task | Passed | Requests (model calls) | Tool calls (failed) | 429s | Wall time | Error |
| ---- | ------ | ---------------------- | ------------------- | ---- | --------- | ----- |
| config-question | yes | 9 (9) | 12 (2) | 0 | 12.3s |  |
| fix-failing-test | no | 25 (25) | 29 (2) | 0 | 7m 50s | request_limit: stopped after 25 model requests |
| long-file | no | 8 (26) | 26 (19) | 0 | 2m 33s |  |
| rename-across-files | yes | 25 (25) | 50 (15) | 0 | 56.7s |  |
| shapes-perimeter | no | 50 (50) | 98 (14) | 0 | 1m 16s | request_limit: stopped after 50 model requests |

| Task | Request | Step | Attempt | Outcome | Finish | Input | Uncached input | Cache read | Output | Input remaining | Output remaining | Time | Tool calls (✗ failed) |
| ---- | ------- | ---- | ------- | ------- | ------ | ----- | -------------- | ---------- | ------ | --------------- | ---------------- | ---- | --------------------- |
| config-question | 1 | 1 | 1 | ok | tool-calls | 2,069 | 2,069 | 0 | 80 | 9,999,000 | 2,000,000 | 1.2s | list_directory |
| config-question | 2 | 1 | 1 | ok | tool-calls | 2,220 | 2,220 | 0 | 69 | 9,999,000 | 2,000,000 | 1.3s | read_file |
| config-question | 3 | 1 | 1 | ok | tool-calls | 2,256 | 2,256 | 0 | 68 | 9,999,000 | 2,000,000 | 1.1s | read_file |
| config-question | 4 | 1 | 1 | ok | tool-calls | 2,244 | 2,244 | 0 | 66 | 9,999,000 | 2,000,000 | 1.1s | read_file |
| config-question | 5 | 1 | 1 | ok | tool-calls | 2,288 | 2,288 | 0 | 74 | 9,999,000 | 2,000,000 | 1.1s | read_file ✗ |
| config-question | 6 | 1 | 1 | ok | tool-calls | 2,288 | 2,288 | 0 | 84 | 9,999,000 | 2,000,000 | 1.3s | grep ✗ |
| config-question | 7 | 1 | 1 | ok | tool-calls | 2,259 | 2,259 | 0 | 82 | 9,999,000 | 2,000,000 | 1.2s | list_directory |
| config-question | 8 | 1 | 1 | ok | tool-calls | 3,818 | 3,818 | 0 | 232 | 9,997,000 | 2,000,000 | 2.2s | read_file, read_file, read_file, read_file, read_file |
| config-question | 9 | 1 | 1 | ok | stop | 3,034 | 3,034 | 0 | 116 | 9,998,000 | 2,000,000 | 1.6s |  |
| fix-failing-test | 1 | 1 | 1 | ok | tool-calls | 2,823 | 2,823 | 0 | 71 | 9,999,000 | 2,000,000 | 1.3s | bash |
| fix-failing-test | 2 | 1 | 1 | ok | tool-calls | 3,492 | 3,492 | 0 | 67 | 9,998,000 | 2,000,000 | 1.3s | read_file ✗ |
| fix-failing-test | 3 | 1 | 1 | ok | tool-calls | 2,934 | 2,934 | 0 | 60 | 9,998,000 | 2,000,000 | 1.2s | list_directory |
| fix-failing-test | 4 | 1 | 1 | ok | tool-calls | 2,965 | 2,965 | 0 | 103 | 9,998,000 | 2,000,000 | 1.4s | read_file, list_directory |
| fix-failing-test | 5 | 1 | 1 | ok | tool-calls | 3,139 | 3,139 | 0 | 114 | 9,998,000 | 2,000,000 | 1.4s | read_file, read_file |
| fix-failing-test | 6 | 1 | 1 | ok | tool-calls | 3,306 | 3,306 | 0 | 78 | 9,998,000 | 2,000,000 | 1.2s | bash |
| fix-failing-test | 7 | 1 | 1 | ok | tool-calls | 3,013 | 3,013 | 0 | 63 | 9,998,000 | 2,000,000 | 1.1s | bash |
| fix-failing-test | 8 | 1 | 1 | ok | tool-calls | 3,207 | 3,207 | 0 | 55 | 9,998,000 | 2,000,000 | 1.0s | read_file |
| fix-failing-test | 9 | 1 | 1 | ok | tool-calls | 3,039 | 3,039 | 0 | 68 | 9,998,000 | 2,000,000 | 1.3s | glob |
| fix-failing-test | 10 | 1 | 1 | ok | tool-calls | 3,003 | 3,003 | 0 | 108 | 9,998,000 | 2,000,000 | 1.4s | read_file, read_file |
| fix-failing-test | 11 | 1 | 1 | ok | tool-calls | 3,338 | 3,338 | 0 | 69 | 9,998,000 | 2,000,000 | 1.1s | bash |
| fix-failing-test | 12 | 1 | 1 | ok | tool-calls | 3,294 | 3,294 | 0 | 75 | 9,998,000 | 2,000,000 | 1.4s | bash |
| fix-failing-test | 13 | 1 | 1 | ok | tool-calls | 3,059 | 3,059 | 0 | 65 | 9,998,000 | 2,000,000 | 1.1s | glob |
| fix-failing-test | 14 | 1 | 1 | ok | tool-calls | 3,011 | 3,011 | 0 | 111 | 9,998,000 | 2,000,000 | 1.5s | read_file, read_file |
| fix-failing-test | 15 | 1 | 1 | ok | tool-calls | 3,343 | 3,343 | 0 | 438 | 9,998,000 | 2,000,000 | 4.1s | edit_file ✗ |
| fix-failing-test | 16 | 1 | 1 | ok | tool-calls | 3,378 | 3,378 | 0 | 68 | 9,998,000 | 2,000,000 | 1.1s | read_file |
| fix-failing-test | 17 | 1 | 1 | ok | tool-calls | 3,227 | 3,227 | 0 | 76 | 9,998,000 | 2,000,000 | 1.2s | read_file |
| fix-failing-test | 18 | 1 | 1 | ok | tool-calls | 3,342 | 3,342 | 0 | 67 | 9,998,000 | 2,000,000 | 1.1s | read_file |
| fix-failing-test | 19 | 1 | 1 | ok | tool-calls | 3,226 | 3,226 | 0 | 75 | 9,998,000 | 2,000,000 | 1.2s | read_file |
| fix-failing-test | 20 | 1 | 1 | ok | tool-calls | 3,345 | 3,345 | 0 | 67 | 9,998,000 | 2,000,000 | 1.0s | read_file |
| fix-failing-test | 21 | 1 | 1 | ok | tool-calls | 3,234 | 3,234 | 0 | 77 | 9,998,000 | 2,000,000 | 1.3s | read_file |
| fix-failing-test | 22 | 1 | 1 | ok | tool-calls | 3,356 | 3,356 | 0 | 67 | 9,998,000 | 2,000,000 | 1.0s | read_file |
| fix-failing-test | 23 | 1 | 1 | ok | tool-calls | 3,240 | 3,240 | 0 | 69 | 9,998,000 | 2,000,000 | 1.2s | read_file |
| fix-failing-test | 24 | 1 | 1 | ok | tool-calls | 3,337 | 3,337 | 0 | 67 | 9,998,000 | 2,000,000 | 1.1s | read_file |
| fix-failing-test | 25 | 1 | 1 | ok | tool-calls | 3,222 | 3,222 | 0 | 77 | 9,998,000 | 2,000,000 | 1.3s | read_file |
| long-file | 1 | 1 | 1 | ok | tool-calls | 2,874 | 2,874 | 0 | 109 | 9,999,000 | 2,000,000 | 1.4s | read_file, list_directory |
| long-file | 2 | 1 | 1 | ok | length | 3,153 | 3,153 | 0 | 1,024 | 9,998,000 | 1,999,000 | 7.2s | write_file ✗ |
| long-file | 2 | 2 | 1 | ok | length | 3,375 | 3,375 | 0 | 1,024 | 9,998,000 | 1,999,000 | 7.2s | write_file ✗ |
| long-file | 2 | 3 | 1 | ok | length | 3,572 | 3,572 | 0 | 1,024 | 9,998,000 | 1,999,000 | 7.3s | write_file ✗ |
| long-file | 2 | 4 | 1 | ok | length | 3,758 | 3,758 | 0 | 1,024 | 9,998,000 | 1,999,000 | 7.1s | write_file ✗ |
| long-file | 2 | 5 | 1 | ok | length | 3,943 | 3,943 | 0 | 1,024 | 9,998,000 | 1,999,000 | 7.1s | write_file ✗ |
| long-file | 2 | 6 | 1 | ok | length | 4,137 | 4,137 | 0 | 1,024 | 9,997,000 | 1,999,000 | 7.2s | write_file ✗ |
| long-file | 2 | 7 | 1 | ok | length | 4,328 | 4,328 | 0 | 1,024 | 9,997,000 | 1,999,000 | 7.5s | write_file ✗ |
| long-file | 2 | 8 | 1 | ok | length | 4,516 | 4,516 | 0 | 1,024 | 9,997,000 | 1,999,000 | 7.3s | write_file ✗ |
| long-file | 2 | 9 | 1 | ok | length | 4,709 | 4,709 | 0 | 1,024 | 9,997,000 | 1,999,000 | 7.5s | write_file ✗ |
| long-file | 2 | 10 | 1 | ok | length | 4,921 | 4,921 | 0 | 1,024 | 9,997,000 | 1,999,000 | 7.2s | write_file ✗ |
| long-file | 3 | 1 | 1 | ok | length | 3,186 | 3,186 | 0 | 1,024 | 9,998,000 | 1,999,000 | 7.2s | write_file ✗ |
| long-file | 3 | 2 | 1 | ok | tool-calls | 3,382 | 3,382 | 0 | 92 | 9,998,000 | 2,000,000 | 1.5s | read_file |
| long-file | 4 | 1 | 1 | ok | tool-calls | 3,112 | 3,112 | 0 | 65 | 9,998,000 | 2,000,000 | 1.1s | read_file |
| long-file | 5 | 1 | 1 | ok | length | 3,121 | 3,121 | 0 | 1,024 | 9,998,000 | 1,999,000 | 7.2s | write_file ✗ |
| long-file | 5 | 2 | 1 | ok | length | 3,317 | 3,317 | 0 | 1,024 | 9,998,000 | 1,999,000 | 7.3s | write_file ✗ |
| long-file | 5 | 3 | 1 | ok | length | 3,506 | 3,506 | 0 | 1,024 | 9,998,000 | 1,999,000 | 7.3s | write_file ✗ |
| long-file | 5 | 4 | 1 | ok | length | 3,701 | 3,701 | 0 | 1,024 | 9,998,000 | 1,999,000 | 7.4s | write_file ✗ |
| long-file | 5 | 5 | 1 | ok | tool-calls | 3,902 | 3,902 | 0 | 66 | 9,998,000 | 2,000,000 | 1.2s | list_directory |
| long-file | 6 | 1 | 1 | ok | tool-calls | 3,107 | 3,107 | 0 | 61 | 9,998,000 | 2,000,000 | 1.2s | list_directory |
| long-file | 7 | 1 | 1 | ok | tool-calls | 3,094 | 3,094 | 0 | 74 | 9,998,000 | 2,000,000 | 1.2s | read_file |
| long-file | 8 | 1 | 1 | ok | length | 3,101 | 3,101 | 0 | 1,024 | 9,998,000 | 1,999,000 | 7.4s | write_file ✗ |
| long-file | 8 | 2 | 1 | ok | length | 3,298 | 3,298 | 0 | 1,024 | 9,998,000 | 1,999,000 | 7.2s | write_file ✗ |
| long-file | 8 | 3 | 1 | ok | length | 3,480 | 3,480 | 0 | 1,024 | 9,998,000 | 1,999,000 | 7.2s | write_file ✗ |
| long-file | 8 | 4 | 1 | ok | length | 3,687 | 3,687 | 0 | 1,024 | 9,998,000 | 1,999,000 | 7.2s | write_file ✗ |
| long-file | 8 | 5 | 1 | ok | length | 3,890 | 3,890 | 0 | 1,024 | 9,998,000 | 1,999,000 | 7.4s |  |
| rename-across-files | 1 | 1 | 1 | ok | tool-calls | 2,840 | 2,840 | 0 | 138 | 9,999,000 | 2,000,000 | 1.6s | bash |
| rename-across-files | 2 | 1 | 1 | ok | tool-calls | 3,070 | 3,070 | 0 | 67 | 9,998,000 | 2,000,000 | 1.3s | grep ✗ |
| rename-across-files | 3 | 1 | 1 | ok | tool-calls | 2,979 | 2,979 | 0 | 119 | 9,998,000 | 2,000,000 | 1.6s | bash |
| rename-across-files | 4 | 1 | 1 | ok | tool-calls | 3,105 | 3,105 | 0 | 100 | 9,998,000 | 2,000,000 | 1.3s | bash |
| rename-across-files | 5 | 1 | 1 | ok | tool-calls | 3,324 | 3,324 | 0 | 284 | 9,998,000 | 2,000,000 | 2.7s | read_file, read_file, read_file, read_file, read_file, read_file |
| rename-across-files | 6 | 1 | 1 | ok | length | 4,047 | 4,047 | 0 | 1,024 | 9,997,000 | 1,999,000 | 7.7s | edit_file ✗, edit_file, edit_file, edit_file, edit_file |
| rename-across-files | 7 | 1 | 1 | ok | tool-calls | 4,343 | 4,343 | 0 | 73 | 9,997,000 | 2,000,000 | 1.4s | read_file |
| rename-across-files | 8 | 1 | 1 | ok | tool-calls | 3,364 | 3,364 | 0 | 71 | 9,998,000 | 2,000,000 | 1.2s | read_file |
| rename-across-files | 9 | 1 | 1 | ok | length | 3,254 | 3,254 | 0 | 1,024 | 9,998,000 | 1,999,000 | 7.6s | edit_file ✗, edit_file ✗, edit_file ✗, edit_file ✗, edit_file ✗, edit_file ✗, edit_file ✗, edit_file ✗ |
| rename-across-files | 10 | 1 | 1 | ok | tool-calls | 4,357 | 4,357 | 0 | 234 | 9,997,000 | 2,000,000 | 2.4s | read_file, read_file, read_file, read_file, read_file |
| rename-across-files | 11 | 1 | 1 | ok | tool-calls | 4,073 | 4,073 | 0 | 95 | 9,998,000 | 2,000,000 | 1.5s | read_file |
| rename-across-files | 12 | 1 | 1 | ok | tool-calls | 3,275 | 3,275 | 0 | 526 | 9,998,000 | 1,999,000 | 4.2s | edit_file ✗, edit_file ✗, edit_file ✗, edit_file |
| rename-across-files | 13 | 1 | 1 | ok | tool-calls | 3,749 | 3,749 | 0 | 74 | 9,998,000 | 2,000,000 | 1.3s | read_file |
| rename-across-files | 14 | 1 | 1 | ok | tool-calls | 3,374 | 3,374 | 0 | 78 | 9,998,000 | 2,000,000 | 1.3s | read_file |
| rename-across-files | 15 | 1 | 1 | ok | tool-calls | 3,226 | 3,226 | 0 | 92 | 9,998,000 | 2,000,000 | 1.3s | read_file |
| rename-across-files | 16 | 1 | 1 | ok | tool-calls | 3,410 | 3,410 | 0 | 78 | 9,998,000 | 2,000,000 | 1.2s | read_file |
| rename-across-files | 17 | 1 | 1 | ok | tool-calls | 3,285 | 3,285 | 0 | 413 | 9,998,000 | 2,000,000 | 3.7s | edit_file ✗, edit_file ✗ |
| rename-across-files | 18 | 1 | 1 | ok | tool-calls | 3,491 | 3,491 | 0 | 74 | 9,998,000 | 2,000,000 | 1.2s | read_file |
| rename-across-files | 19 | 1 | 1 | ok | tool-calls | 3,315 | 3,315 | 0 | 349 | 9,998,000 | 2,000,000 | 3.1s | edit_file |
| rename-across-files | 20 | 1 | 1 | ok | tool-calls | 3,375 | 3,375 | 0 | 174 | 9,998,000 | 2,000,000 | 1.8s | read_file, read_file, read_file |
| rename-across-files | 21 | 1 | 1 | ok | tool-calls | 3,670 | 3,670 | 0 | 85 | 9,998,000 | 2,000,000 | 1.4s | bash |
| rename-across-files | 22 | 1 | 1 | ok | tool-calls | 3,184 | 3,184 | 0 | 62 | 9,998,000 | 2,000,000 | 1.3s | list_directory |
| rename-across-files | 23 | 1 | 1 | ok | tool-calls | 3,169 | 3,169 | 0 | 51 | 9,998,000 | 2,000,000 | 1.0s | git_status |
| rename-across-files | 24 | 1 | 1 | ok | tool-calls | 3,184 | 3,184 | 0 | 46 | 9,998,000 | 2,000,000 | 0.9s | git_diff |
| rename-across-files | 25 | 1 | 1 | ok | stop | 4,324 | 4,324 | 0 | 185 | 9,997,000 | 2,000,000 | 2.1s |  |
| shapes-perimeter | 1 | 1 | 1 | ok | tool-calls | 2,906 | 2,906 | 0 | 107 | 9,999,000 | 2,000,000 | 1.2s | list_directory, list_directory |
| shapes-perimeter | 2 | 1 | 1 | ok | tool-calls | 3,252 | 3,252 | 0 | 290 | 9,998,000 | 2,000,000 | 2.1s | read_file, read_file, read_file, read_file, read_file, read_file |
| shapes-perimeter | 3 | 1 | 1 | ok | tool-calls | 3,654 | 3,654 | 0 | 74 | 9,998,000 | 2,000,000 | 1.0s | read_file ✗ |
| shapes-perimeter | 4 | 1 | 1 | ok | tool-calls | 3,100 | 3,100 | 0 | 62 | 9,998,000 | 2,000,000 | 0.9s | list_directory |
| shapes-perimeter | 5 | 1 | 1 | ok | tool-calls | 3,049 | 3,049 | 0 | 72 | 9,998,000 | 2,000,000 | 0.9s | read_file |
| shapes-perimeter | 6 | 1 | 1 | ok | tool-calls | 3,257 | 3,257 | 0 | 294 | 9,998,000 | 2,000,000 | 2.0s | read_file, read_file, read_file, read_file ✗, read_file ✗, read_file |
| shapes-perimeter | 7 | 1 | 1 | ok | tool-calls | 3,740 | 3,740 | 0 | 69 | 9,998,000 | 2,000,000 | 1.0s | list_directory |
| shapes-perimeter | 8 | 1 | 1 | ok | tool-calls | 3,173 | 3,173 | 0 | 289 | 9,998,000 | 2,000,000 | 1.9s | read_file, read_file, read_file, read_file, read_file, read_file |
| shapes-perimeter | 9 | 1 | 1 | ok | tool-calls | 3,729 | 3,729 | 0 | 76 | 9,998,000 | 2,000,000 | 1.1s | read_file |
| shapes-perimeter | 10 | 1 | 1 | ok | tool-calls | 3,315 | 3,315 | 0 | 291 | 9,998,000 | 2,000,000 | 2.0s | read_file, read_file, read_file, read_file ✗, read_file ✗, read_file |
| shapes-perimeter | 11 | 1 | 1 | ok | tool-calls | 3,795 | 3,795 | 0 | 72 | 9,998,000 | 2,000,000 | 1.1s | glob |
| shapes-perimeter | 12 | 1 | 1 | ok | tool-calls | 3,081 | 3,081 | 0 | 289 | 9,998,000 | 2,000,000 | 2.7s | read_file, read_file, read_file, read_file, read_file, read_file |
| shapes-perimeter | 13 | 1 | 1 | ok | tool-calls | 3,664 | 3,664 | 0 | 72 | 9,998,000 | 2,000,000 | 1.3s | read_file ✗ |
| shapes-perimeter | 14 | 1 | 1 | ok | tool-calls | 3,097 | 3,097 | 0 | 109 | 9,998,000 | 2,000,000 | 1.5s | list_directory |
| shapes-perimeter | 15 | 1 | 1 | ok | tool-calls | 3,118 | 3,118 | 0 | 112 | 9,998,000 | 2,000,000 | 1.5s | list_directory |
| shapes-perimeter | 16 | 1 | 1 | ok | tool-calls | 3,085 | 3,085 | 0 | 113 | 9,998,000 | 2,000,000 | 1.3s | list_directory |
| shapes-perimeter | 17 | 1 | 1 | ok | tool-calls | 3,155 | 3,155 | 0 | 592 | 9,998,000 | 1,999,000 | 4.6s | read_file, read_file, read_file, read_file, read_file, read_file |
| shapes-perimeter | 18 | 1 | 1 | ok | tool-calls | 3,947 | 3,947 | 0 | 117 | 9,998,000 | 2,000,000 | 1.5s | read_file ✗ |
| shapes-perimeter | 19 | 1 | 1 | ok | tool-calls | 3,063 | 3,063 | 0 | 116 | 9,998,000 | 2,000,000 | 1.5s | list_directory |
| shapes-perimeter | 20 | 1 | 1 | ok | tool-calls | 3,149 | 3,149 | 0 | 588 | 9,998,000 | 1,999,000 | 4.4s | read_file, read_file, read_file, read_file, read_file, read_file |
| shapes-perimeter | 21 | 1 | 1 | ok | tool-calls | 3,938 | 3,938 | 0 | 308 | 9,998,000 | 2,000,000 | 2.7s | read_file ✗, read_file ✗, read_file ✗ |
| shapes-perimeter | 22 | 1 | 1 | ok | tool-calls | 3,511 | 3,511 | 0 | 62 | 9,998,000 | 2,000,000 | 1.2s | bash |
| shapes-perimeter | 23 | 1 | 1 | ok | tool-calls | 3,050 | 3,050 | 0 | 82 | 9,998,000 | 2,000,000 | 1.2s | bash |
| shapes-perimeter | 24 | 1 | 1 | ok | tool-calls | 3,102 | 3,102 | 0 | 70 | 9,998,000 | 2,000,000 | 1.4s | read_file |
| shapes-perimeter | 25 | 1 | 1 | ok | tool-calls | 3,087 | 3,087 | 0 | 74 | 9,998,000 | 2,000,000 | 1.2s | read_file |
| shapes-perimeter | 26 | 1 | 1 | ok | tool-calls | 3,029 | 3,029 | 0 | 65 | 9,998,000 | 2,000,000 | 1.1s | glob |
| shapes-perimeter | 27 | 1 | 1 | ok | tool-calls | 3,003 | 3,003 | 0 | 60 | 9,998,000 | 2,000,000 | 1.1s | list_directory |
| shapes-perimeter | 28 | 1 | 1 | ok | tool-calls | 3,052 | 3,052 | 0 | 64 | 9,998,000 | 2,000,000 | 1.1s | list_directory |
| shapes-perimeter | 29 | 1 | 1 | ok | tool-calls | 3,013 | 3,013 | 0 | 66 | 9,998,000 | 2,000,000 | 1.2s | list_directory |
| shapes-perimeter | 30 | 1 | 1 | ok | tool-calls | 3,087 | 3,087 | 0 | 103 | 9,998,000 | 2,000,000 | 1.4s | read_file ✗, read_file |
| shapes-perimeter | 31 | 1 | 1 | ok | tool-calls | 3,151 | 3,151 | 0 | 61 | 9,998,000 | 2,000,000 | 1.0s | list_directory |
| shapes-perimeter | 32 | 1 | 1 | ok | tool-calls | 3,044 | 3,044 | 0 | 75 | 9,998,000 | 2,000,000 | 1.1s | list_directory |
| shapes-perimeter | 33 | 1 | 1 | ok | tool-calls | 3,017 | 3,017 | 0 | 64 | 9,998,000 | 2,000,000 | 1.2s | list_directory |
| shapes-perimeter | 34 | 1 | 1 | ok | tool-calls | 3,090 | 3,090 | 0 | 188 | 9,998,000 | 2,000,000 | 1.9s | read_file, read_file ✗, read_file, read_file |
| shapes-perimeter | 35 | 1 | 1 | ok | tool-calls | 3,492 | 3,492 | 0 | 69 | 9,998,000 | 2,000,000 | 1.1s | glob |
| shapes-perimeter | 36 | 1 | 1 | ok | tool-calls | 3,004 | 3,004 | 0 | 68 | 9,998,000 | 2,000,000 | 1.1s | read_file |
| shapes-perimeter | 37 | 1 | 1 | ok | tool-calls | 3,203 | 3,203 | 0 | 69 | 9,998,000 | 2,000,000 | 1.2s | read_file |
| shapes-perimeter | 38 | 1 | 1 | ok | tool-calls | 3,091 | 3,091 | 0 | 154 | 9,998,000 | 2,000,000 | 1.8s | read_file, read_file, read_file |
| shapes-perimeter | 39 | 1 | 1 | ok | tool-calls | 3,263 | 3,263 | 0 | 111 | 9,998,000 | 2,000,000 | 1.4s | read_file, read_file ✗ |
| shapes-perimeter | 40 | 1 | 1 | ok | tool-calls | 3,256 | 3,256 | 0 | 60 | 9,998,000 | 2,000,000 | 1.1s | list_directory |
| shapes-perimeter | 41 | 1 | 1 | ok | tool-calls | 3,053 | 3,053 | 0 | 162 | 9,998,000 | 2,000,000 | 1.8s | read_file, read_file, list_directory |
| shapes-perimeter | 42 | 1 | 1 | ok | tool-calls | 3,411 | 3,411 | 0 | 110 | 9,998,000 | 2,000,000 | 1.5s | read_file, glob |
| shapes-perimeter | 43 | 1 | 1 | ok | tool-calls | 3,207 | 3,207 | 0 | 67 | 9,998,000 | 2,000,000 | 1.1s | read_file |
| shapes-perimeter | 44 | 1 | 1 | ok | tool-calls | 3,203 | 3,203 | 0 | 69 | 9,998,000 | 2,000,000 | 1.1s | read_file |
| shapes-perimeter | 45 | 1 | 1 | ok | tool-calls | 3,092 | 3,092 | 0 | 65 | 9,998,000 | 2,000,000 | 1.4s | read_file ✗ |
| shapes-perimeter | 46 | 1 | 1 | ok | tool-calls | 3,059 | 3,059 | 0 | 62 | 9,998,000 | 2,000,000 | 1.2s | list_directory |
| shapes-perimeter | 47 | 1 | 1 | ok | tool-calls | 3,045 | 3,045 | 0 | 62 | 9,998,000 | 2,000,000 | 1.0s | list_directory |
| shapes-perimeter | 48 | 1 | 1 | ok | tool-calls | 3,011 | 3,011 | 0 | 65 | 9,998,000 | 2,000,000 | 1.1s | list_directory |
| shapes-perimeter | 49 | 1 | 1 | ok | tool-calls | 3,083 | 3,083 | 0 | 70 | 9,998,000 | 2,000,000 | 1.1s | read_file |
| shapes-perimeter | 50 | 1 | 1 | ok | tool-calls | 3,084 | 3,084 | 0 | 64 | 9,998,000 | 2,000,000 | 1.1s | glob |

</details>

## 2026-12-10 · `74cc4fc`

Command: `bun run eval --model claude-sonnet-4-6 --max-output-tokens 128000`

| Model | Max output | Passed | Input tokens | Uncached input | Output tokens | Cost (USD) | Wall time | 429s | `length` stops |
| ----- | ---------- | ------ | ------------ | -------------- | ------------- | ---------- | --------- | ---- | -------------- |
| claude-sonnet-4-6 | 128,000 | 3/5 (60%) | 380,016 | 153,540 | 17,461 | $0.80 | 4m 8s | 0 | 0 |

<details><summary>claude-sonnet-4-6, max output 128,000: tasks and per-request data</summary>

| Task | Passed | Requests (model calls) | Tool calls (failed) | 429s | Wall time | Error |
| ---- | ------ | ---------------------- | ------------------- | ---- | --------- | ----- |
| config-question | yes | 3 (3) | 7 (0) | 0 | 8.6s |  |
| fix-failing-test | yes | 24 (24) | 38 (0) | 0 | 52.2s |  |
| long-file | no | 20 (20) | 41 (0) | 0 | 31.4s | request_limit: stopped after 20 model requests |
| rename-across-files | yes | 14 (14) | 35 (3) | 0 | 46.3s |  |
| shapes-perimeter | no | 50 (50) | 199 (0) | 0 | 1m 49s | request_limit: stopped after 50 model requests |

| Task | Request | Step | Attempt | Outcome | Finish | Input | Uncached input | Cache read | Output | Input remaining | Output remaining | Time | Tool calls (✗ failed) |
| ---- | ------- | ---- | ------- | ------- | ------ | ----- | -------------- | ---------- | ------ | --------------- | ---------------- | ---- | --------------------- |
| config-question | 1 | 1 | 1 | ok | tool-calls | 2,070 | 2,070 | 0 | 107 | 9,999,000 | 2,000,000 | 2.0s | glob, git_status |
| config-question | 2 | 1 | 1 | ok | tool-calls | 2,321 | 2,321 | 0 | 223 | 9,999,000 | 2,000,000 | 2.6s | read_file, read_file, read_file, read_file, read_file |
| config-question | 3 | 1 | 1 | ok | stop | 2,943 | 2,943 | 0 | 222 | 9,998,000 | 2,000,000 | 3.9s |  |
| fix-failing-test | 1 | 1 | 1 | ok | tool-calls | 2,824 | 727 | 0 | 88 | 9,999,000 | 2,000,000 | 1.9s | list_directory, git_status |
| fix-failing-test | 2 | 1 | 1 | ok | tool-calls | 3,046 | 949 | 2,097 | 91 | 10,000,000 | 2,000,000 | 1.3s | list_directory, read_file |
| fix-failing-test | 3 | 1 | 1 | ok | tool-calls | 3,112 | 1,015 | 2,097 | 101 | 10,000,000 | 2,000,000 | 1.5s | read_file, read_file |
| fix-failing-test | 4 | 1 | 1 | ok | tool-calls | 3,267 | 1,170 | 2,097 | 346 | 10,000,000 | 2,000,000 | 5.7s | write_file |
| fix-failing-test | 5 | 1 | 1 | ok | tool-calls | 3,205 | 1,108 | 2,097 | 72 | 10,000,000 | 2,000,000 | 1.4s | bash |
| fix-failing-test | 6 | 1 | 1 | ok | tool-calls | 3,130 | 1,033 | 2,097 | 88 | 10,000,000 | 2,000,000 | 1.9s | list_directory, git_status |
| fix-failing-test | 7 | 1 | 1 | ok | tool-calls | 3,215 | 1,118 | 2,097 | 121 | 10,000,000 | 2,000,000 | 2.2s | list_directory, git_diff |
| fix-failing-test | 8 | 1 | 1 | ok | tool-calls | 3,505 | 1,408 | 2,097 | 133 | 10,000,000 | 2,000,000 | 2.2s | read_file, read_file |
| fix-failing-test | 9 | 1 | 1 | ok | tool-calls | 3,578 | 1,481 | 2,097 | 98 | 10,000,000 | 2,000,000 | 1.5s | bash, git_diff |
| fix-failing-test | 10 | 1 | 1 | ok | tool-calls | 3,575 | 1,478 | 2,097 | 145 | 10,000,000 | 2,000,000 | 2.8s | read_file, glob |
| fix-failing-test | 11 | 1 | 1 | ok | tool-calls | 3,451 | 1,354 | 2,097 | 79 | 10,000,000 | 2,000,000 | 2.3s | read_file, git_status |
| fix-failing-test | 12 | 1 | 1 | ok | tool-calls | 3,471 | 1,374 | 2,097 | 99 | 10,000,000 | 2,000,000 | 1.6s | read_file, git_diff |
| fix-failing-test | 13 | 1 | 1 | ok | tool-calls | 3,721 | 1,624 | 2,097 | 78 | 10,000,000 | 2,000,000 | 1.7s | glob |
| fix-failing-test | 14 | 1 | 1 | ok | tool-calls | 3,209 | 1,112 | 2,097 | 79 | 10,000,000 | 2,000,000 | 1.3s | read_file, git_status |
| fix-failing-test | 15 | 1 | 1 | ok | tool-calls | 3,494 | 1,397 | 2,097 | 99 | 10,000,000 | 2,000,000 | 1.5s | read_file, git_diff |
| fix-failing-test | 16 | 1 | 1 | ok | tool-calls | 3,744 | 1,647 | 2,097 | 89 | 10,000,000 | 2,000,000 | 1.8s | bash |
| fix-failing-test | 17 | 1 | 1 | ok | tool-calls | 3,265 | 1,168 | 2,097 | 36 | 10,000,000 | 2,000,000 | 0.9s | git_status |
| fix-failing-test | 18 | 1 | 1 | ok | tool-calls | 3,241 | 1,144 | 2,097 | 58 | 10,000,000 | 2,000,000 | 1.0s | git_diff |
| fix-failing-test | 19 | 1 | 1 | ok | tool-calls | 3,504 | 1,407 | 2,097 | 57 | 10,000,000 | 2,000,000 | 1.1s | bash |
| fix-failing-test | 20 | 1 | 1 | ok | tool-calls | 3,302 | 1,205 | 2,097 | 109 | 10,000,000 | 2,000,000 | 2.3s | git_diff, git_status |
| fix-failing-test | 21 | 1 | 1 | ok | tool-calls | 3,372 | 1,275 | 2,097 | 58 | 10,000,000 | 2,000,000 | 1.1s | git_diff |
| fix-failing-test | 22 | 1 | 1 | ok | tool-calls | 3,516 | 1,419 | 2,097 | 101 | 10,000,000 | 2,000,000 | 1.6s | read_file, read_file |
| fix-failing-test | 23 | 1 | 1 | ok | tool-calls | 3,689 | 1,592 | 2,097 | 107 | 10,000,000 | 2,000,000 | 1.8s | git_diff, bash |
| fix-failing-test | 24 | 1 | 1 | ok | stop | 3,695 | 1,598 | 2,097 | 503 | 10,000,000 | 1,999,000 | 9.1s |  |
| long-file | 1 | 1 | 1 | ok | tool-calls | 2,875 | 778 | 2,097 | 83 | 10,000,000 | 2,000,000 | 1.7s | glob, git_status |
| long-file | 2 | 1 | 1 | ok | tool-calls | 3,071 | 974 | 2,097 | 135 | 10,000,000 | 2,000,000 | 1.8s | read_file, read_file, read_file |
| long-file | 3 | 1 | 1 | ok | tool-calls | 3,285 | 1,188 | 2,097 | 108 | 10,000,000 | 2,000,000 | 1.9s | glob, glob |
| long-file | 4 | 1 | 1 | ok | tool-calls | 3,071 | 974 | 2,097 | 69 | 10,000,000 | 2,000,000 | 1.1s | list_directory |
| long-file | 5 | 1 | 1 | ok | tool-calls | 4,033 | 1,936 | 2,097 | 135 | 9,999,000 | 2,000,000 | 1.9s | read_file, read_file, read_file |
| long-file | 6 | 1 | 1 | ok | tool-calls | 3,299 | 1,202 | 2,097 | 55 | 10,000,000 | 2,000,000 | 1.1s | glob |
| long-file | 7 | 1 | 1 | ok | tool-calls | 2,977 | 880 | 2,097 | 105 | 10,000,000 | 2,000,000 | 1.7s | list_directory, glob |
| long-file | 8 | 1 | 1 | ok | tool-calls | 4,139 | 2,042 | 2,097 | 135 | 9,999,000 | 2,000,000 | 1.9s | read_file, read_file, read_file |
| long-file | 9 | 1 | 1 | ok | tool-calls | 3,299 | 1,202 | 2,097 | 55 | 10,000,000 | 2,000,000 | 1.1s | glob |
| long-file | 10 | 1 | 1 | ok | tool-calls | 2,977 | 880 | 2,097 | 105 | 10,000,000 | 2,000,000 | 1.6s | list_directory, glob |
| long-file | 11 | 1 | 1 | ok | tool-calls | 4,139 | 2,042 | 2,097 | 135 | 9,999,000 | 2,000,000 | 1.8s | read_file, read_file, read_file |
| long-file | 12 | 1 | 1 | ok | tool-calls | 3,299 | 1,202 | 2,097 | 55 | 10,000,000 | 2,000,000 | 1.1s | glob |
| long-file | 13 | 1 | 1 | ok | tool-calls | 2,977 | 880 | 2,097 | 81 | 10,000,000 | 2,000,000 | 1.9s | list_directory, glob |
| long-file | 14 | 1 | 1 | ok | tool-calls | 3,115 | 1,018 | 2,097 | 135 | 10,000,000 | 2,000,000 | 1.7s | read_file, read_file, read_file |
| long-file | 15 | 1 | 1 | ok | tool-calls | 3,299 | 1,202 | 2,097 | 55 | 10,000,000 | 2,000,000 | 1.1s | glob |
| long-file | 16 | 1 | 1 | ok | tool-calls | 2,977 | 880 | 2,097 | 105 | 10,000,000 | 2,000,000 | 1.6s | list_directory, glob |
| long-file | 17 | 1 | 1 | ok | tool-calls | 4,139 | 2,042 | 2,097 | 135 | 9,999,000 | 2,000,000 | 1.9s | read_file, read_file, read_file |
| long-file | 18 | 1 | 1 | ok | tool-calls | 3,299 | 1,202 | 2,097 | 55 | 10,000,000 | 2,000,000 | 1.1s | glob |
| long-file | 19 | 1 | 1 | ok | tool-calls | 2,977 | 880 | 2,097 | 81 | 10,000,000 | 2,000,000 | 1.4s | list_directory, glob |
| long-file | 20 | 1 | 1 | ok | tool-calls | 3,115 | 1,018 | 2,097 | 135 | 10,000,000 | 2,000,000 | 1.7s | read_file, read_file, read_file |
| rename-across-files | 1 | 1 | 1 | ok | tool-calls | 2,841 | 744 | 2,097 | 84 | 10,000,000 | 2,000,000 | 1.7s | git_status, glob |
| rename-across-files | 2 | 1 | 1 | ok | tool-calls | 3,070 | 973 | 2,097 | 354 | 10,000,000 | 2,000,000 | 3.8s | read_file, read_file, read_file, read_file, read_file, read_file, read_file, read_file |
| rename-across-files | 3 | 1 | 1 | ok | tool-calls | 4,308 | 2,211 | 2,097 | 1,100 | 9,999,000 | 2,000,000 | 10.9s | edit_file, edit_file, edit_file, edit_file, edit_file, edit_file |
| rename-across-files | 4 | 1 | 1 | ok | tool-calls | 4,162 | 2,065 | 2,097 | 90 | 10,000,000 | 2,000,000 | 2.7s | grep ✗ |
| rename-across-files | 5 | 1 | 1 | ok | tool-calls | 3,021 | 924 | 2,097 | 100 | 10,000,000 | 2,000,000 | 2.0s | git_status, list_directory |
| rename-across-files | 6 | 1 | 1 | ok | tool-calls | 4,694 | 2,597 | 2,097 | 353 | 9,999,000 | 2,000,000 | 4.8s | git_diff, read_file, read_file, read_file, read_file, read_file, read_file, read_file |
| rename-across-files | 7 | 1 | 1 | ok | tool-calls | 5,561 | 3,464 | 2,097 | 121 | 9,998,000 | 2,000,000 | 3.0s | grep ✗ |
| rename-across-files | 8 | 1 | 1 | ok | tool-calls | 3,134 | 1,037 | 2,097 | 59 | 10,000,000 | 2,000,000 | 1.0s | bash |
| rename-across-files | 9 | 1 | 1 | ok | tool-calls | 3,179 | 1,082 | 2,097 | 180 | 10,000,000 | 2,000,000 | 3.3s | bash, bash |
| rename-across-files | 10 | 1 | 1 | ok | tool-calls | 3,658 | 1,561 | 2,097 | 134 | 10,000,000 | 2,000,000 | 2.5s | edit_file |
| rename-across-files | 11 | 1 | 1 | ok | tool-calls | 3,229 | 1,132 | 2,097 | 71 | 10,000,000 | 2,000,000 | 1.6s | grep ✗ |
| rename-across-files | 12 | 1 | 1 | ok | tool-calls | 3,203 | 1,106 | 2,097 | 59 | 10,000,000 | 2,000,000 | 1.1s | bash |
| rename-across-files | 13 | 1 | 1 | ok | tool-calls | 3,171 | 1,074 | 2,097 | 80 | 10,000,000 | 2,000,000 | 1.7s | bash |
| rename-across-files | 14 | 1 | 1 | ok | stop | 3,263 | 1,166 | 2,097 | 249 | 10,000,000 | 2,000,000 | 5.5s |  |
| shapes-perimeter | 1 | 1 | 1 | ok | tool-calls | 2,907 | 810 | 2,097 | 108 | 10,000,000 | 2,000,000 | 1.9s | list_directory, list_directory |
| shapes-perimeter | 2 | 1 | 1 | ok | tool-calls | 3,212 | 1,115 | 2,097 | 318 | 10,000,000 | 2,000,000 | 3.3s | read_file, read_file, read_file, read_file, read_file, read_file, read_file |
| shapes-perimeter | 3 | 1 | 1 | ok | tool-calls | 3,926 | 1,829 | 2,097 | 146 | 10,000,000 | 2,000,000 | 2.1s | read_file, read_file, list_directory |
| shapes-perimeter | 4 | 1 | 1 | ok | tool-calls | 3,407 | 1,310 | 2,097 | 328 | 10,000,000 | 2,000,000 | 3.5s | read_file, read_file, read_file, read_file, read_file, read_file, list_directory |
| shapes-perimeter | 5 | 1 | 1 | ok | tool-calls | 3,756 | 1,659 | 2,097 | 136 | 10,000,000 | 2,000,000 | 1.9s | read_file, read_file, glob |
| shapes-perimeter | 6 | 1 | 1 | ok | tool-calls | 3,491 | 1,394 | 2,097 | 316 | 10,000,000 | 2,000,000 | 3.0s | read_file, read_file, read_file, read_file, read_file, read_file, read_file |
| shapes-perimeter | 7 | 1 | 1 | ok | tool-calls | 3,838 | 1,741 | 2,097 | 92 | 10,000,000 | 2,000,000 | 1.7s | glob, read_file |
| shapes-perimeter | 8 | 1 | 1 | ok | tool-calls | 3,158 | 1,061 | 2,097 | 97 | 10,000,000 | 2,000,000 | 1.4s | list_directory, read_file |
| shapes-perimeter | 9 | 1 | 1 | ok | tool-calls | 3,434 | 1,337 | 2,097 | 355 | 10,000,000 | 2,000,000 | 3.5s | read_file, read_file, read_file, read_file, read_file, read_file, read_file, read_file |
| shapes-perimeter | 10 | 1 | 1 | ok | tool-calls | 3,940 | 1,843 | 2,097 | 52 | 10,000,000 | 2,000,000 | 1.1s | glob |
| shapes-perimeter | 11 | 1 | 1 | ok | tool-calls | 3,031 | 934 | 2,097 | 94 | 10,000,000 | 2,000,000 | 1.5s | list_directory, read_file |
| shapes-perimeter | 12 | 1 | 1 | ok | tool-calls | 3,252 | 1,155 | 2,097 | 276 | 10,000,000 | 2,000,000 | 2.7s | read_file, read_file, read_file, read_file, read_file, read_file |
| shapes-perimeter | 13 | 1 | 1 | ok | tool-calls | 3,668 | 1,571 | 2,097 | 130 | 10,000,000 | 2,000,000 | 1.8s | list_directory, list_directory, read_file |
| shapes-perimeter | 14 | 1 | 1 | ok | tool-calls | 3,340 | 1,243 | 2,097 | 318 | 10,000,000 | 2,000,000 | 3.1s | read_file, read_file, read_file, read_file, read_file, read_file, read_file |
| shapes-perimeter | 15 | 1 | 1 | ok | tool-calls | 3,952 | 1,855 | 2,097 | 96 | 10,000,000 | 2,000,000 | 1.4s | read_file, read_file |
| shapes-perimeter | 16 | 1 | 1 | ok | tool-calls | 3,252 | 1,155 | 2,097 | 91 | 10,000,000 | 2,000,000 | 1.4s | list_directory, list_directory |
| shapes-perimeter | 17 | 1 | 1 | ok | tool-calls | 3,238 | 1,141 | 2,097 | 357 | 10,000,000 | 2,000,000 | 3.7s | read_file, read_file, read_file, read_file, read_file, read_file, read_file, read_file |
| shapes-perimeter | 18 | 1 | 1 | ok | tool-calls | 4,054 | 1,957 | 2,097 | 67 | 10,000,000 | 2,000,000 | 1.3s | read_file |
| shapes-perimeter | 19 | 1 | 1 | ok | tool-calls | 3,133 | 1,036 | 2,097 | 90 | 10,000,000 | 2,000,000 | 1.4s | list_directory, glob |
| shapes-perimeter | 20 | 1 | 1 | ok | tool-calls | 3,234 | 1,137 | 2,097 | 355 | 10,000,000 | 2,000,000 | 3.7s | read_file, read_file, read_file, read_file, read_file, read_file, read_file, glob |
| shapes-perimeter | 21 | 1 | 1 | ok | tool-calls | 4,035 | 1,938 | 2,097 | 96 | 10,000,000 | 2,000,000 | 1.5s | read_file, read_file |
| shapes-perimeter | 22 | 1 | 1 | ok | tool-calls | 3,261 | 1,164 | 2,097 | 91 | 10,000,000 | 2,000,000 | 1.4s | list_directory, glob |
| shapes-perimeter | 23 | 1 | 1 | ok | tool-calls | 3,235 | 1,138 | 2,097 | 355 | 10,000,000 | 2,000,000 | 3.4s | read_file, read_file, read_file, read_file, read_file, read_file, read_file, glob |
| shapes-perimeter | 24 | 1 | 1 | ok | tool-calls | 4,035 | 1,938 | 2,097 | 96 | 10,000,000 | 2,000,000 | 1.7s | read_file, read_file |
| shapes-perimeter | 25 | 1 | 1 | ok | tool-calls | 3,261 | 1,164 | 2,097 | 91 | 10,000,000 | 2,000,000 | 2.0s | list_directory, glob |
| shapes-perimeter | 26 | 1 | 1 | ok | tool-calls | 3,235 | 1,138 | 2,097 | 276 | 10,000,000 | 2,000,000 | 2.7s | read_file, read_file, read_file, read_file, read_file, read_file |
| shapes-perimeter | 27 | 1 | 1 | ok | tool-calls | 3,677 | 1,580 | 2,097 | 130 | 10,000,000 | 2,000,000 | 1.9s | list_directory, list_directory, read_file |
| shapes-perimeter | 28 | 1 | 1 | ok | tool-calls | 3,349 | 1,252 | 2,097 | 318 | 10,000,000 | 2,000,000 | 3.1s | read_file, read_file, read_file, read_file, read_file, read_file, read_file |
| shapes-perimeter | 29 | 1 | 1 | ok | tool-calls | 3,961 | 1,864 | 2,097 | 96 | 10,000,000 | 2,000,000 | 1.4s | read_file, read_file |
| shapes-perimeter | 30 | 1 | 1 | ok | tool-calls | 3,261 | 1,164 | 2,097 | 91 | 10,000,000 | 2,000,000 | 1.4s | list_directory, list_directory |
| shapes-perimeter | 31 | 1 | 1 | ok | tool-calls | 3,247 | 1,150 | 2,097 | 355 | 10,000,000 | 2,000,000 | 3.5s | read_file, read_file, read_file, read_file, read_file, read_file, read_file, glob |
| shapes-perimeter | 32 | 1 | 1 | ok | tool-calls | 4,035 | 1,938 | 2,097 | 96 | 10,000,000 | 2,000,000 | 1.4s | read_file, read_file |
| shapes-perimeter | 33 | 1 | 1 | ok | tool-calls | 3,261 | 1,164 | 2,097 | 91 | 10,000,000 | 2,000,000 | 1.6s | list_directory, glob |
| shapes-perimeter | 34 | 1 | 1 | ok | tool-calls | 3,235 | 1,138 | 2,097 | 355 | 10,000,000 | 2,000,000 | 3.5s | read_file, read_file, read_file, read_file, read_file, read_file, read_file, glob |
| shapes-perimeter | 35 | 1 | 1 | ok | tool-calls | 4,035 | 1,938 | 2,097 | 96 | 10,000,000 | 2,000,000 | 1.3s | read_file, read_file |
| shapes-perimeter | 36 | 1 | 1 | ok | tool-calls | 3,261 | 1,164 | 2,097 | 91 | 10,000,000 | 2,000,000 | 1.4s | list_directory, list_directory |
| shapes-perimeter | 37 | 1 | 1 | ok | tool-calls | 3,247 | 1,150 | 2,097 | 355 | 10,000,000 | 2,000,000 | 3.6s | read_file, read_file, read_file, read_file, read_file, read_file, read_file, glob |
| shapes-perimeter | 38 | 1 | 1 | ok | tool-calls | 4,035 | 1,938 | 2,097 | 96 | 10,000,000 | 2,000,000 | 1.5s | read_file, read_file |
| shapes-perimeter | 39 | 1 | 1 | ok | tool-calls | 3,261 | 1,164 | 2,097 | 91 | 10,000,000 | 2,000,000 | 1.5s | list_directory, glob |
| shapes-perimeter | 40 | 1 | 1 | ok | tool-calls | 3,235 | 1,138 | 2,097 | 276 | 10,000,000 | 2,000,000 | 2.8s | read_file, read_file, read_file, read_file, read_file, read_file |
| shapes-perimeter | 41 | 1 | 1 | ok | tool-calls | 3,677 | 1,580 | 2,097 | 130 | 10,000,000 | 2,000,000 | 1.8s | list_directory, list_directory, read_file |
| shapes-perimeter | 42 | 1 | 1 | ok | tool-calls | 3,349 | 1,252 | 2,097 | 318 | 10,000,000 | 2,000,000 | 3.3s | read_file, read_file, read_file, read_file, read_file, read_file, read_file |
| shapes-perimeter | 43 | 1 | 1 | ok | tool-calls | 3,961 | 1,864 | 2,097 | 96 | 10,000,000 | 2,000,000 | 1.5s | read_file, read_file |
| shapes-perimeter | 44 | 1 | 1 | ok | tool-calls | 3,261 | 1,164 | 2,097 | 91 | 10,000,000 | 2,000,000 | 1.5s | list_directory, glob |
| shapes-perimeter | 45 | 1 | 1 | ok | tool-calls | 3,235 | 1,138 | 2,097 | 355 | 10,000,000 | 2,000,000 | 3.4s | read_file, read_file, read_file, read_file, read_file, read_file, read_file, glob |
| shapes-perimeter | 46 | 1 | 1 | ok | tool-calls | 4,035 | 1,938 | 2,097 | 96 | 10,000,000 | 2,000,000 | 1.4s | read_file, read_file |
| shapes-perimeter | 47 | 1 | 1 | ok | tool-calls | 3,261 | 1,164 | 2,097 | 91 | 10,000,000 | 2,000,000 | 1.5s | list_directory, glob |
| shapes-perimeter | 48 | 1 | 1 | ok | tool-calls | 3,235 | 1,138 | 2,097 | 355 | 10,000,000 | 2,000,000 | 3.4s | read_file, read_file, read_file, read_file, read_file, read_file, read_file, glob |
| shapes-perimeter | 49 | 1 | 1 | ok | tool-calls | 4,035 | 1,938 | 2,097 | 96 | 10,000,000 | 2,000,000 | 1.6s | read_file, read_file |
| shapes-perimeter | 50 | 1 | 1 | ok | tool-calls | 3,261 | 1,164 | 2,097 | 91 | 10,000,000 | 2,000,000 | 1.4s | list_directory, list_directory |

</details>

## 2026-12-10 · `52a6c5f-dirty`

Command: `bun run eval --model claude-sonnet-4-6`

Day 2 checkpoint. "Dirty" means only an untracked, temporary e2e driver in
`apps/cli`; the code under test is `52a6c5f`. The model's own output limit
(no `--max-output-tokens`), `buildModelContext`, adaptive thinking at high
effort and prompt caching. Compare the Day 1.5 Sonnet rows: 3/5 and $0.79.

| Model | Max output | Passed | Input tokens | Uncached input | Output tokens | Cost (USD) | Wall time | 429s | `length` stops |
| ----- | ---------- | ------ | ------------ | -------------- | ------------- | ---------- | --------- | ---- | -------------- |
| claude-sonnet-4-6 | 128,000 | 5/5 (100%) | 187,639 | 48 | 11,935 | $0.31 | 2m 44s | 0 | 0 |

<details><summary>claude-sonnet-4-6, max output 128,000: tasks and per-request data</summary>

| Task | Passed | Requests (model calls) | Tool calls (failed) | 429s | Wall time | Error |
| ---- | ------ | ---------------------- | ------------------- | ---- | --------- | ----- |
| config-question | yes | 3 (3) | 7 (0) | 0 | 10.0s |  |
| fix-failing-test | yes | 8 (8) | 10 (0) | 0 | 28.5s |  |
| long-file | yes | 7 (7) | 10 (0) | 0 | 46.2s |  |
| rename-across-files | yes | 7 (7) | 21 (1) | 0 | 33.7s |  |
| shapes-perimeter | yes | 13 (13) | 25 (0) | 0 | 45.9s |  |

| Task | Request | Step | Attempt | Outcome | Finish | Input | Uncached input | Cache read | Cache write | Output | Input remaining | Output remaining | Time | Tool calls (✗ failed) |
| ---- | ------- | ---- | ------- | ------- | ------ | ----- | -------------- | ---------- | ----------- | ------ | --------------- | ---------------- | ---- | --------------------- |
| config-question | 1 | 1 | 1 | ok | tool-calls | 2,070 | 3 | 1,703 | 364 | 144 | 10,000,000 | 2,000,000 | 2.7s | glob, git_status |
| config-question | 2 | 1 | 1 | ok | tool-calls | 2,358 | 1 | 2,067 | 290 | 223 | 10,000,000 | 2,000,000 | 2.4s | read_file, read_file, read_file, read_file, read_file |
| config-question | 3 | 1 | 1 | ok | stop | 3,217 | 1 | 2,357 | 859 | 242 | 10,000,000 | 2,000,000 | 4.8s |  |
| fix-failing-test | 1 | 1 | 1 | ok | tool-calls | 2,824 | 3 | 0 | 2,821 | 102 | 9,999,000 | 2,000,000 | 1.7s | git_status, list_directory |
| fix-failing-test | 2 | 1 | 1 | ok | tool-calls | 3,060 | 1 | 2,821 | 238 | 91 | 10,000,000 | 2,000,000 | 1.2s | list_directory, read_file |
| fix-failing-test | 3 | 1 | 1 | ok | tool-calls | 3,331 | 1 | 3,059 | 271 | 101 | 10,000,000 | 2,000,000 | 1.4s | read_file, read_file |
| fix-failing-test | 4 | 1 | 1 | ok | tool-calls | 3,757 | 1 | 3,330 | 426 | 599 | 10,000,000 | 1,999,000 | 9.1s | bash |
| fix-failing-test | 5 | 1 | 1 | ok | tool-calls | 4,408 | 1 | 3,756 | 651 | 57 | 10,000,000 | 2,000,000 | 0.9s | bash |
| fix-failing-test | 6 | 1 | 1 | ok | tool-calls | 5,063 | 1 | 4,407 | 655 | 546 | 10,000,000 | 1,999,000 | 8.3s | edit_file |
| fix-failing-test | 7 | 1 | 1 | ok | tool-calls | 5,626 | 1 | 5,062 | 563 | 57 | 10,000,000 | 2,000,000 | 1.1s | bash |
| fix-failing-test | 8 | 1 | 1 | ok | stop | 5,776 | 1 | 5,625 | 150 | 253 | 10,000,000 | 2,000,000 | 4.6s |  |
| long-file | 1 | 1 | 1 | ok | tool-calls | 2,875 | 3 | 2,468 | 404 | 138 | 10,000,000 | 2,000,000 | 2.6s | list_directory, glob |
| long-file | 2 | 1 | 1 | ok | tool-calls | 3,139 | 1 | 2,872 | 266 | 135 | 10,000,000 | 2,000,000 | 1.8s | read_file, read_file, read_file |
| long-file | 3 | 1 | 1 | ok | tool-calls | 3,537 | 1 | 3,138 | 398 | 117 | 10,000,000 | 2,000,000 | 1.8s | glob, glob |
| long-file | 4 | 1 | 1 | ok | tool-calls | 3,731 | 1 | 3,536 | 194 | 2,025 | 10,000,000 | 1,999,000 | 18.9s | write_file |
| long-file | 5 | 1 | 1 | ok | tool-calls | 5,776 | 1 | 3,730 | 2,045 | 57 | 10,000,000 | 2,000,000 | 1.2s | bash |
| long-file | 6 | 1 | 1 | ok | tool-calls | 5,974 | 1 | 5,775 | 198 | 830 | 10,000,000 | 2,000,000 | 12.3s | bash |
| long-file | 7 | 1 | 1 | ok | stop | 6,935 | 1 | 5,973 | 961 | 319 | 10,000,000 | 2,000,000 | 7.5s |  |
| rename-across-files | 1 | 1 | 1 | ok | tool-calls | 2,841 | 3 | 2,468 | 370 | 128 | 10,000,000 | 2,000,000 | 2.2s | git_status, grep ✗ |
| rename-across-files | 2 | 1 | 1 | ok | tool-calls | 3,069 | 1 | 2,838 | 230 | 147 | 10,000,000 | 2,000,000 | 1.9s | bash, list_directory |
| rename-across-files | 3 | 1 | 1 | ok | tool-calls | 5,101 | 1 | 3,068 | 2,032 | 489 | 9,999,000 | 2,000,000 | 7.1s | read_file, read_file, read_file, read_file, read_file, read_file |
| rename-across-files | 4 | 1 | 1 | ok | tool-calls | 6,443 | 1 | 5,100 | 1,342 | 949 | 10,000,000 | 1,999,000 | 10.2s | edit_file, edit_file, edit_file, edit_file, edit_file, edit_file |
| rename-across-files | 5 | 1 | 1 | ok | tool-calls | 7,585 | 1 | 6,442 | 1,142 | 414 | 10,000,000 | 2,000,000 | 5.2s | edit_file, edit_file, edit_file |
| rename-across-files | 6 | 1 | 1 | ok | tool-calls | 8,102 | 1 | 7,584 | 517 | 150 | 10,000,000 | 2,000,000 | 2.8s | bash, bash |
| rename-across-files | 7 | 1 | 1 | ok | stop | 8,420 | 1 | 8,101 | 318 | 227 | 10,000,000 | 2,000,000 | 4.1s |  |
| shapes-perimeter | 1 | 1 | 1 | ok | tool-calls | 2,907 | 3 | 2,468 | 436 | 137 | 10,000,000 | 2,000,000 | 2.4s | list_directory, glob |
| shapes-perimeter | 2 | 1 | 1 | ok | tool-calls | 3,238 | 1 | 2,904 | 333 | 276 | 10,000,000 | 2,000,000 | 2.8s | read_file, read_file, read_file, read_file, read_file, read_file |
| shapes-perimeter | 3 | 1 | 1 | ok | tool-calls | 3,956 | 1 | 3,237 | 718 | 130 | 10,000,000 | 2,000,000 | 1.6s | read_file, list_directory, read_file |
| shapes-perimeter | 4 | 1 | 1 | ok | tool-calls | 4,311 | 1 | 3,955 | 355 | 59 | 10,000,000 | 2,000,000 | 1.0s | read_file |
| shapes-perimeter | 5 | 1 | 1 | ok | tool-calls | 4,599 | 1 | 4,310 | 288 | 112 | 10,000,000 | 2,000,000 | 2.0s | glob |
| shapes-perimeter | 6 | 1 | 1 | ok | tool-calls | 4,793 | 1 | 4,598 | 194 | 57 | 10,000,000 | 2,000,000 | 0.9s | read_file |
| shapes-perimeter | 7 | 1 | 1 | ok | tool-calls | 4,967 | 1 | 4,792 | 174 | 1,584 | 10,000,000 | 1,999,000 | 16.9s | edit_file, edit_file, edit_file, edit_file, edit_file, edit_file |
| shapes-perimeter | 8 | 1 | 1 | ok | tool-calls | 6,744 | 1 | 4,966 | 1,777 | 354 | 10,000,000 | 2,000,000 | 5.6s | write_file |
| shapes-perimeter | 9 | 1 | 1 | ok | tool-calls | 7,117 | 1 | 6,743 | 373 | 57 | 10,000,000 | 2,000,000 | 1.1s | bash |
| shapes-perimeter | 10 | 1 | 1 | ok | tool-calls | 7,267 | 1 | 7,116 | 150 | 146 | 10,000,000 | 2,000,000 | 2.4s | edit_file |
| shapes-perimeter | 11 | 1 | 1 | ok | tool-calls | 7,430 | 1 | 7,266 | 163 | 76 | 10,000,000 | 2,000,000 | 1.5s | bash |
| shapes-perimeter | 12 | 1 | 1 | ok | tool-calls | 7,569 | 1 | 7,429 | 139 | 61 | 10,000,000 | 2,000,000 | 1.0s | bash |
| shapes-perimeter | 13 | 1 | 1 | ok | stop | 7,723 | 1 | 7,568 | 154 | 346 | 10,000,000 | 2,000,000 | 6.4s |  |

</details>
