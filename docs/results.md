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

## Day 2 repeat runs · `ca3e5e0` (3 runs per model)

Commands: `bun run eval --model claude-sonnet-4-6` and `bun run eval --model claude-haiku-4-5`, three times each, on `master` after PRs #10 and #11 (each model at its own output limit). Means are computed from the raw JSON in `evals/.runs/` with the report's own cost function, not from the rounded costs. The six raw runs follow this section, in the order they finished.

| Model | Runs | Mean pass rate | Passed per run | Mean cost (USD) | Cost per run (USD) | Mean wall time | Uncached share of input | 429s | `length` stops |
| ----- | ---- | -------------- | -------------- | --------------- | ------------------ | -------------- | ----------------------- | ---- | -------------- |
| claude-sonnet-4-6 | 3 | 100% (15/15) | 5/5, 5/5, 5/5 | $0.30 | $0.32, $0.30, $0.29 | 2m 46s | 0.03% | 0 | 0 |
| claude-haiku-4-5 | 3 | 100% (15/15) | 5/5, 5/5, 5/5 | $0.17 | $0.19, $0.15, $0.17 | 1m 47s | 24% | 0 | 0 |

Against the Day 1.5 baseline (1,024 cap): Sonnet 3/5 at $0.79, Haiku 2/5 at $0.62.

Haiku writes no prompt cache until a request passes about 3k tokens (every early request in its runs shows cache write 0), so its first requests per task are fully uncached; Sonnet caches from the first request. Haiku is cheaper per run anyway.

## 2026-12-10 · `ca3e5e0`

Command: `bun run eval --model claude-haiku-4-5`

| Model | Max output | Passed | Input tokens | Uncached input | Output tokens | Cost (USD) | Wall time | 429s | `length` stops |
| ----- | ---------- | ------ | ------------ | -------------- | ------------- | ---------- | --------- | ---- | -------------- |
| claude-haiku-4-5 | 64,000 | 5/5 (100%) | 297,163 | 75,763 | 10,953 | $0.19 | 1m 58s | 0 | 0 |

<details><summary>claude-haiku-4-5, max output 64,000: tasks and per-request data</summary>

| Task | Passed | Requests (model calls) | Tool calls (failed) | 429s | Wall time | Error |
| ---- | ------ | ---------------------- | ------------------- | ---- | --------- | ----- |
| config-question | yes | 8 (8) | 11 (1) | 0 | 11.5s |  |
| fix-failing-test | yes | 11 (11) | 11 (0) | 0 | 17.6s |  |
| long-file | yes | 10 (10) | 11 (0) | 0 | 26.6s |  |
| rename-across-files | yes | 12 (12) | 33 (1) | 0 | 33.4s |  |
| shapes-perimeter | yes | 19 (19) | 25 (0) | 0 | 28.9s |  |

| Task | Request | Step | Attempt | Outcome | Finish | Input | Uncached input | Cache read | Cache write | Output | Input remaining | Output remaining | Time | Tool calls (✗ failed) |
| ---- | ------- | ---- | ------- | ------- | ------ | ----- | -------------- | ---------- | ----------- | ------ | --------------- | ---------------- | ---- | --------------------- |
| config-question | 1 | 1 | 1 | ok | tool-calls | 2,069 | 2,069 | 0 | 0 | 81 | 9,999,000 | 2,000,000 | 1.4s | list_directory ✗ |
| config-question | 2 | 1 | 1 | ok | tool-calls | 2,176 | 2,176 | 0 | 0 | 60 | 9,999,000 | 2,000,000 | 1.1s | list_directory |
| config-question | 3 | 1 | 1 | ok | tool-calls | 2,307 | 2,307 | 0 | 0 | 109 | 9,999,000 | 2,000,000 | 1.4s | read_file, list_directory |
| config-question | 4 | 1 | 1 | ok | tool-calls | 2,616 | 2,616 | 0 | 0 | 109 | 9,998,000 | 2,000,000 | 1.3s | read_file, read_file |
| config-question | 5 | 1 | 1 | ok | tool-calls | 2,934 | 2,934 | 0 | 0 | 73 | 9,998,000 | 2,000,000 | 1.2s | list_directory |
| config-question | 6 | 1 | 1 | ok | tool-calls | 3,074 | 3,074 | 0 | 0 | 152 | 9,998,000 | 2,000,000 | 1.6s | read_file, read_file, read_file |
| config-question | 7 | 1 | 1 | ok | tool-calls | 3,666 | 3,666 | 0 | 0 | 83 | 9,997,000 | 2,000,000 | 1.2s | list_directory |
| config-question | 8 | 1 | 1 | ok | stop | 3,789 | 3,789 | 0 | 0 | 180 | 9,997,000 | 2,000,000 | 2.2s |  |
| fix-failing-test | 1 | 1 | 1 | ok | tool-calls | 2,823 | 2,823 | 0 | 0 | 120 | 9,999,000 | 2,000,000 | 1.6s | bash |
| fix-failing-test | 2 | 1 | 1 | ok | tool-calls | 2,994 | 2,994 | 0 | 0 | 66 | 9,998,000 | 2,000,000 | 1.1s | list_directory |
| fix-failing-test | 3 | 1 | 1 | ok | tool-calls | 3,116 | 3,116 | 0 | 0 | 112 | 9,998,000 | 2,000,000 | 1.4s | read_file, read_file |
| fix-failing-test | 4 | 1 | 1 | ok | tool-calls | 3,550 | 3,550 | 0 | 0 | 66 | 9,998,000 | 2,000,000 | 1.1s | list_directory |
| fix-failing-test | 5 | 1 | 1 | ok | tool-calls | 3,672 | 3,672 | 0 | 0 | 69 | 9,998,000 | 2,000,000 | 1.0s | read_file |
| fix-failing-test | 6 | 1 | 1 | ok | tool-calls | 3,829 | 3,829 | 0 | 0 | 75 | 9,998,000 | 2,000,000 | 1.2s | bash |
| fix-failing-test | 7 | 1 | 1 | ok | tool-calls | 3,960 | 3,960 | 0 | 0 | 64 | 9,998,000 | 2,000,000 | 1.1s | bash |
| fix-failing-test | 8 | 1 | 1 | ok | tool-calls | 4,624 | 5 | 0 | 4,619 | 398 | 9,997,000 | 2,000,000 | 3.7s | edit_file |
| fix-failing-test | 9 | 1 | 1 | ok | tool-calls | 5,039 | 5 | 4,619 | 415 | 67 | 10,000,000 | 2,000,000 | 1.2s | bash |
| fix-failing-test | 10 | 1 | 1 | ok | tool-calls | 5,199 | 5 | 5,034 | 160 | 74 | 10,000,000 | 2,000,000 | 1.2s | read_file |
| fix-failing-test | 11 | 1 | 1 | ok | stop | 5,415 | 5 | 5,194 | 216 | 222 | 10,000,000 | 2,000,000 | 2.9s |  |
| long-file | 1 | 1 | 1 | ok | tool-calls | 2,874 | 2,874 | 0 | 0 | 116 | 9,999,000 | 2,000,000 | 1.5s | read_file, list_directory |
| long-file | 2 | 1 | 1 | ok | tool-calls | 3,156 | 3,156 | 0 | 0 | 1,236 | 9,998,000 | 1,999,000 | 8.5s | write_file |
| long-file | 3 | 1 | 1 | ok | tool-calls | 4,412 | 5 | 0 | 4,407 | 69 | 9,998,000 | 2,000,000 | 1.2s | bash |
| long-file | 4 | 1 | 1 | ok | tool-calls | 4,623 | 5 | 4,407 | 211 | 106 | 10,000,000 | 2,000,000 | 1.3s | glob, glob |
| long-file | 5 | 1 | 1 | ok | tool-calls | 4,806 | 7 | 4,618 | 181 | 70 | 10,000,000 | 2,000,000 | 1.1s | list_directory |
| long-file | 6 | 1 | 1 | ok | tool-calls | 4,932 | 5 | 4,799 | 128 | 55 | 10,000,000 | 2,000,000 | 1.0s | read_file |
| long-file | 7 | 1 | 1 | ok | tool-calls | 5,071 | 5 | 4,927 | 139 | 202 | 10,000,000 | 2,000,000 | 2.3s | bash |
| long-file | 8 | 1 | 1 | ok | tool-calls | 8,025 | 5 | 5,066 | 2,954 | 262 | 9,999,000 | 2,000,000 | 3.2s | bash |
| long-file | 9 | 1 | 1 | ok | tool-calls | 8,385 | 5 | 8,020 | 360 | 108 | 10,000,000 | 2,000,000 | 1.4s | read_file |
| long-file | 10 | 1 | 1 | ok | stop | 8,961 | 5 | 8,380 | 576 | 262 | 10,000,000 | 2,000,000 | 3.8s |  |
| rename-across-files | 1 | 1 | 1 | ok | tool-calls | 2,840 | 2,840 | 0 | 0 | 139 | 9,999,000 | 2,000,000 | 2.1s | bash |
| rename-across-files | 2 | 1 | 1 | ok | tool-calls | 3,071 | 3,071 | 0 | 0 | 67 | 9,998,000 | 2,000,000 | 2.0s | grep ✗ |
| rename-across-files | 3 | 1 | 1 | ok | tool-calls | 3,170 | 3,170 | 0 | 0 | 96 | 9,998,000 | 2,000,000 | 1.4s | bash |
| rename-across-files | 4 | 1 | 1 | ok | tool-calls | 3,589 | 3,589 | 0 | 0 | 275 | 9,998,000 | 2,000,000 | 2.7s | read_file, read_file, read_file, read_file, read_file, read_file |
| rename-across-files | 5 | 1 | 1 | ok | tool-calls | 4,717 | 7 | 0 | 4,710 | 1,153 | 9,997,000 | 1,999,000 | 8.4s | edit_file, edit_file, edit_file, edit_file, edit_file, edit_file, edit_file, edit_file, edit_file |
| rename-across-files | 6 | 1 | 1 | ok | tool-calls | 6,153 | 7 | 4,710 | 1,436 | 115 | 10,000,000 | 2,000,000 | 1.6s | bash |
| rename-across-files | 7 | 1 | 1 | ok | tool-calls | 6,415 | 5 | 6,146 | 264 | 162 | 10,000,000 | 2,000,000 | 1.9s | read_file, read_file, read_file |
| rename-across-files | 8 | 1 | 1 | ok | tool-calls | 7,109 | 7 | 6,410 | 692 | 421 | 10,000,000 | 2,000,000 | 3.6s | edit_file, edit_file, edit_file |
| rename-across-files | 9 | 1 | 1 | ok | tool-calls | 7,633 | 7 | 7,102 | 524 | 104 | 10,000,000 | 2,000,000 | 1.5s | bash |
| rename-across-files | 10 | 1 | 1 | ok | tool-calls | 7,771 | 5 | 7,626 | 140 | 283 | 10,000,000 | 2,000,000 | 2.6s | read_file, read_file, read_file, read_file, read_file, read_file |
| rename-across-files | 11 | 1 | 1 | ok | tool-calls | 8,929 | 7 | 7,766 | 1,156 | 80 | 10,000,000 | 2,000,000 | 1.3s | bash |
| rename-across-files | 12 | 1 | 1 | ok | stop | 9,102 | 5 | 8,922 | 175 | 430 | 10,000,000 | 2,000,000 | 4.1s |  |
| shapes-perimeter | 1 | 1 | 1 | ok | tool-calls | 2,906 | 2,906 | 0 | 0 | 163 | 9,999,000 | 2,000,000 | 1.5s | list_directory, read_file, list_directory |
| shapes-perimeter | 2 | 1 | 1 | ok | tool-calls | 3,329 | 3,329 | 0 | 0 | 290 | 9,998,000 | 2,000,000 | 1.9s | read_file, read_file, read_file, read_file, read_file, read_file |
| shapes-perimeter | 3 | 1 | 1 | ok | tool-calls | 4,061 | 4,061 | 0 | 0 | 74 | 9,997,000 | 2,000,000 | 1.0s | read_file |
| shapes-perimeter | 4 | 1 | 1 | ok | tool-calls | 4,364 | 5 | 0 | 4,359 | 71 | 9,997,000 | 2,000,000 | 0.9s | read_file |
| shapes-perimeter | 5 | 1 | 1 | ok | tool-calls | 4,552 | 5 | 4,359 | 188 | 280 | 10,000,000 | 2,000,000 | 2.3s | edit_file |
| shapes-perimeter | 6 | 1 | 1 | ok | tool-calls | 4,849 | 5 | 4,547 | 297 | 154 | 10,000,000 | 2,000,000 | 1.7s | edit_file |
| shapes-perimeter | 7 | 1 | 1 | ok | tool-calls | 5,020 | 5 | 4,844 | 171 | 167 | 10,000,000 | 2,000,000 | 1.3s | edit_file |
| shapes-perimeter | 8 | 1 | 1 | ok | tool-calls | 5,204 | 5 | 5,015 | 184 | 187 | 10,000,000 | 2,000,000 | 1.4s | edit_file |
| shapes-perimeter | 9 | 1 | 1 | ok | tool-calls | 5,408 | 5 | 5,199 | 204 | 232 | 10,000,000 | 2,000,000 | 1.6s | edit_file |
| shapes-perimeter | 10 | 1 | 1 | ok | tool-calls | 5,657 | 5 | 5,403 | 249 | 200 | 10,000,000 | 2,000,000 | 1.6s | edit_file |
| shapes-perimeter | 11 | 1 | 1 | ok | tool-calls | 5,874 | 5 | 5,652 | 217 | 275 | 10,000,000 | 2,000,000 | 2.6s | write_file |
| shapes-perimeter | 12 | 1 | 1 | ok | tool-calls | 6,168 | 5 | 5,869 | 294 | 70 | 10,000,000 | 2,000,000 | 0.9s | bash |
| shapes-perimeter | 13 | 1 | 1 | ok | tool-calls | 6,290 | 5 | 6,163 | 122 | 60 | 10,000,000 | 2,000,000 | 0.9s | bash |
| shapes-perimeter | 14 | 1 | 1 | ok | tool-calls | 6,436 | 5 | 6,285 | 146 | 53 | 10,000,000 | 2,000,000 | 0.7s | bash |
| shapes-perimeter | 15 | 1 | 1 | ok | tool-calls | 6,582 | 5 | 6,431 | 146 | 142 | 10,000,000 | 2,000,000 | 1.4s | edit_file |
| shapes-perimeter | 16 | 1 | 1 | ok | tool-calls | 6,741 | 5 | 6,577 | 159 | 69 | 10,000,000 | 2,000,000 | 0.9s | bash |
| shapes-perimeter | 17 | 1 | 1 | ok | tool-calls | 6,903 | 5 | 6,736 | 162 | 70 | 10,000,000 | 2,000,000 | 1.0s | read_file |
| shapes-perimeter | 18 | 1 | 1 | ok | tool-calls | 7,033 | 5 | 6,898 | 130 | 76 | 10,000,000 | 2,000,000 | 2.3s | read_file |
| shapes-perimeter | 19 | 1 | 1 | ok | stop | 7,190 | 5 | 7,028 | 157 | 329 | 10,000,000 | 2,000,000 | 2.9s |  |

</details>

## 2026-12-10 · `ca3e5e0`

Command: `bun run eval --model claude-sonnet-4-6`

| Model | Max output | Passed | Input tokens | Uncached input | Output tokens | Cost (USD) | Wall time | 429s | `length` stops |
| ----- | ---------- | ------ | ------------ | -------------- | ------------- | ---------- | --------- | ---- | -------------- |
| claude-sonnet-4-6 | 128,000 | 5/5 (100%) | 173,236 | 46 | 11,958 | $0.32 | 2m 48s | 0 | 0 |

<details><summary>claude-sonnet-4-6, max output 128,000: tasks and per-request data</summary>

| Task | Passed | Requests (model calls) | Tool calls (failed) | 429s | Wall time | Error |
| ---- | ------ | ---------------------- | ------------------- | ---- | --------- | ----- |
| config-question | yes | 3 (3) | 7 (0) | 0 | 10.3s |  |
| fix-failing-test | yes | 7 (7) | 9 (0) | 0 | 26.3s |  |
| long-file | yes | 8 (8) | 12 (0) | 0 | 43.0s |  |
| rename-across-files | yes | 6 (6) | 19 (1) | 0 | 30.4s |  |
| shapes-perimeter | yes | 12 (12) | 26 (0) | 0 | 58.0s |  |

| Task | Request | Step | Attempt | Outcome | Finish | Input | Uncached input | Cache read | Cache write | Output | Input remaining | Output remaining | Time | Tool calls (✗ failed) |
| ---- | ------- | ---- | ------- | ------- | ------ | ----- | -------------- | ---------- | ----------- | ------ | --------------- | ---------------- | ---- | --------------------- |
| config-question | 1 | 1 | 1 | ok | tool-calls | 2,070 | 3 | 0 | 2,067 | 153 | 9,999,000 | 2,000,000 | 2.8s | list_directory, glob |
| config-question | 2 | 1 | 1 | ok | tool-calls | 2,399 | 1 | 2,067 | 331 | 223 | 10,000,000 | 2,000,000 | 2.5s | read_file, read_file, read_file, read_file, read_file |
| config-question | 3 | 1 | 1 | ok | stop | 3,258 | 1 | 2,398 | 859 | 265 | 10,000,000 | 2,000,000 | 4.9s |  |
| fix-failing-test | 1 | 1 | 1 | ok | tool-calls | 2,824 | 3 | 0 | 2,821 | 102 | 9,999,000 | 2,000,000 | 1.7s | git_status, list_directory |
| fix-failing-test | 2 | 1 | 1 | ok | tool-calls | 3,060 | 1 | 2,821 | 238 | 91 | 10,000,000 | 2,000,000 | 1.3s | list_directory, read_file |
| fix-failing-test | 3 | 1 | 1 | ok | tool-calls | 3,331 | 1 | 3,059 | 271 | 101 | 10,000,000 | 2,000,000 | 1.3s | read_file, read_file |
| fix-failing-test | 4 | 1 | 1 | ok | tool-calls | 3,757 | 1 | 3,330 | 426 | 596 | 10,000,000 | 1,999,000 | 8.2s | bash |
| fix-failing-test | 5 | 1 | 1 | ok | tool-calls | 4,953 | 1 | 3,756 | 1,196 | 496 | 10,000,000 | 2,000,000 | 7.9s | edit_file |
| fix-failing-test | 6 | 1 | 1 | ok | tool-calls | 5,466 | 1 | 4,952 | 513 | 57 | 10,000,000 | 2,000,000 | 1.2s | bash |
| fix-failing-test | 7 | 1 | 1 | ok | stop | 5,616 | 1 | 5,465 | 150 | 248 | 10,000,000 | 2,000,000 | 4.7s |  |
| long-file | 1 | 1 | 1 | ok | tool-calls | 2,875 | 3 | 2,468 | 404 | 140 | 10,000,000 | 2,000,000 | 2.6s | list_directory, glob |
| long-file | 2 | 1 | 1 | ok | tool-calls | 3,141 | 1 | 2,872 | 268 | 135 | 10,000,000 | 2,000,000 | 1.6s | read_file, read_file, read_file |
| long-file | 3 | 1 | 1 | ok | tool-calls | 3,539 | 1 | 3,140 | 398 | 133 | 10,000,000 | 2,000,000 | 2.2s | glob, glob |
| long-file | 4 | 1 | 1 | ok | tool-calls | 3,749 | 1 | 3,538 | 210 | 93 | 10,000,000 | 2,000,000 | 1.5s | glob, glob |
| long-file | 5 | 1 | 1 | ok | tool-calls | 3,919 | 1 | 3,748 | 170 | 1,992 | 10,000,000 | 1,999,000 | 19.1s | write_file |
| long-file | 6 | 1 | 1 | ok | tool-calls | 5,931 | 1 | 3,918 | 2,012 | 63 | 10,000,000 | 2,000,000 | 1.2s | bash |
| long-file | 7 | 1 | 1 | ok | tool-calls | 6,135 | 1 | 5,930 | 204 | 323 | 10,000,000 | 2,000,000 | 6.8s | bash |
| long-file | 8 | 1 | 1 | ok | stop | 7,766 | 1 | 6,134 | 1,631 | 364 | 10,000,000 | 2,000,000 | 7.9s |  |
| rename-across-files | 1 | 1 | 1 | ok | tool-calls | 2,841 | 3 | 2,468 | 370 | 118 | 10,000,000 | 2,000,000 | 2.1s | git_status, glob |
| rename-across-files | 2 | 1 | 1 | ok | tool-calls | 3,104 | 1 | 2,838 | 265 | 383 | 10,000,000 | 2,000,000 | 4.1s | read_file, read_file, read_file, read_file, read_file, read_file, read_file, read_file |
| rename-across-files | 3 | 1 | 1 | ok | tool-calls | 4,588 | 1 | 3,103 | 1,484 | 1,547 | 10,000,000 | 1,999,000 | 16.7s | edit_file, edit_file, edit_file, edit_file, edit_file, edit_file |
| rename-across-files | 4 | 1 | 1 | ok | tool-calls | 6,328 | 1 | 4,587 | 1,740 | 122 | 10,000,000 | 2,000,000 | 2.4s | grep ✗, bash |
| rename-across-files | 5 | 1 | 1 | ok | tool-calls | 6,602 | 1 | 6,327 | 274 | 63 | 10,000,000 | 2,000,000 | 1.1s | bash |
| rename-across-files | 6 | 1 | 1 | ok | stop | 6,699 | 1 | 6,601 | 97 | 162 | 10,000,000 | 2,000,000 | 3.8s |  |
| shapes-perimeter | 1 | 1 | 1 | ok | tool-calls | 2,907 | 3 | 2,468 | 436 | 131 | 10,000,000 | 2,000,000 | 5.6s | list_directory, glob |
| shapes-perimeter | 2 | 1 | 1 | ok | tool-calls | 3,232 | 1 | 2,904 | 327 | 276 | 10,000,000 | 2,000,000 | 3.0s | read_file, read_file, read_file, read_file, read_file, read_file |
| shapes-perimeter | 3 | 1 | 1 | ok | tool-calls | 3,950 | 1 | 3,231 | 718 | 415 | 10,000,000 | 2,000,000 | 5.3s | list_directory, read_file, read_file |
| shapes-perimeter | 4 | 1 | 1 | ok | tool-calls | 4,590 | 1 | 3,949 | 640 | 59 | 10,000,000 | 2,000,000 | 1.0s | read_file |
| shapes-perimeter | 5 | 1 | 1 | ok | tool-calls | 4,878 | 1 | 4,589 | 288 | 95 | 10,000,000 | 2,000,000 | 1.8s | glob |
| shapes-perimeter | 6 | 1 | 1 | ok | tool-calls | 5,055 | 1 | 4,877 | 177 | 57 | 10,000,000 | 2,000,000 | 1.1s | read_file |
| shapes-perimeter | 7 | 1 | 1 | ok | tool-calls | 5,229 | 1 | 5,054 | 174 | 1,558 | 10,000,000 | 1,999,000 | 16.8s | edit_file, edit_file, edit_file, edit_file, edit_file, edit_file |
| shapes-perimeter | 8 | 1 | 1 | ok | tool-calls | 6,980 | 1 | 5,228 | 1,751 | 630 | 10,000,000 | 1,999,000 | 9.4s | edit_file, write_file |
| shapes-perimeter | 9 | 1 | 1 | ok | tool-calls | 7,685 | 1 | 6,979 | 705 | 65 | 10,000,000 | 2,000,000 | 1.7s | bash |
| shapes-perimeter | 10 | 1 | 1 | ok | tool-calls | 7,843 | 1 | 7,684 | 158 | 144 | 10,000,000 | 2,000,000 | 2.4s | edit_file |
| shapes-perimeter | 11 | 1 | 1 | ok | tool-calls | 8,004 | 1 | 7,842 | 161 | 166 | 10,000,000 | 2,000,000 | 2.2s | bash, bash |
| shapes-perimeter | 12 | 1 | 1 | ok | stop | 8,932 | 1 | 8,003 | 928 | 392 | 10,000,000 | 2,000,000 | 7.4s |  |

</details>

## 2026-12-10 · `ca3e5e0`

Command: `bun run eval --model claude-haiku-4-5`

| Model | Max output | Passed | Input tokens | Uncached input | Output tokens | Cost (USD) | Wall time | 429s | `length` stops |
| ----- | ---------- | ------ | ------------ | -------------- | ------------- | ---------- | --------- | ---- | -------------- |
| claude-haiku-4-5 | 64,000 | 5/5 (100%) | 235,571 | 51,092 | 10,252 | $0.15 | 1m 40s | 0 | 0 |

<details><summary>claude-haiku-4-5, max output 64,000: tasks and per-request data</summary>

| Task | Passed | Requests (model calls) | Tool calls (failed) | 429s | Wall time | Error |
| ---- | ------ | ---------------------- | ------------------- | ---- | --------- | ----- |
| config-question | yes | 6 (6) | 9 (0) | 0 | 7.7s |  |
| fix-failing-test | yes | 6 (6) | 7 (1) | 0 | 11.2s |  |
| long-file | yes | 9 (9) | 9 (0) | 0 | 21.4s |  |
| rename-across-files | yes | 11 (11) | 40 (1) | 0 | 33.5s |  |
| shapes-perimeter | yes | 15 (15) | 25 (1) | 0 | 26.7s |  |

| Task | Request | Step | Attempt | Outcome | Finish | Input | Uncached input | Cache read | Cache write | Output | Input remaining | Output remaining | Time | Tool calls (✗ failed) |
| ---- | ------- | ---- | ------- | ------- | ------ | ----- | -------------- | ---------- | ----------- | ------ | --------------- | ---------------- | ---- | --------------------- |
| config-question | 1 | 1 | 1 | ok | tool-calls | 2,069 | 2,069 | 0 | 0 | 80 | 9,999,000 | 2,000,000 | 1.3s | list_directory |
| config-question | 2 | 1 | 1 | ok | tool-calls | 2,220 | 2,220 | 0 | 0 | 55 | 9,999,000 | 2,000,000 | 0.9s | read_file |
| config-question | 3 | 1 | 1 | ok | tool-calls | 2,366 | 2,366 | 0 | 0 | 53 | 9,999,000 | 2,000,000 | 0.9s | list_directory |
| config-question | 4 | 1 | 1 | ok | tool-calls | 2,489 | 2,489 | 0 | 0 | 135 | 9,999,000 | 2,000,000 | 1.4s | read_file, read_file, list_directory |
| config-question | 5 | 1 | 1 | ok | tool-calls | 2,913 | 2,913 | 0 | 0 | 143 | 9,998,000 | 2,000,000 | 1.5s | read_file, read_file, read_file |
| config-question | 6 | 1 | 1 | ok | stop | 3,496 | 3,496 | 0 | 0 | 93 | 9,998,000 | 2,000,000 | 1.6s |  |
| fix-failing-test | 1 | 1 | 1 | ok | tool-calls | 2,823 | 2,823 | 0 | 0 | 71 | 9,999,000 | 2,000,000 | 1.1s | bash |
| fix-failing-test | 2 | 1 | 1 | ok | tool-calls | 3,494 | 3,494 | 0 | 0 | 111 | 9,998,000 | 2,000,000 | 1.5s | read_file ✗, glob |
| fix-failing-test | 3 | 1 | 1 | ok | tool-calls | 3,698 | 3,698 | 0 | 0 | 101 | 9,998,000 | 2,000,000 | 1.2s | read_file, read_file |
| fix-failing-test | 4 | 1 | 1 | ok | tool-calls | 4,124 | 7 | 0 | 4,117 | 327 | 9,997,000 | 2,000,000 | 3.1s | edit_file |
| fix-failing-test | 5 | 1 | 1 | ok | tool-calls | 4,468 | 5 | 4,117 | 346 | 69 | 10,000,000 | 2,000,000 | 1.1s | bash |
| fix-failing-test | 6 | 1 | 1 | ok | stop | 4,630 | 5 | 4,463 | 162 | 279 | 10,000,000 | 2,000,000 | 3.1s |  |
| long-file | 1 | 1 | 1 | ok | tool-calls | 2,874 | 2,874 | 0 | 0 | 126 | 9,999,000 | 2,000,000 | 1.6s | read_file, list_directory |
| long-file | 2 | 1 | 1 | ok | tool-calls | 3,166 | 3,166 | 0 | 0 | 1,229 | 9,998,000 | 1,999,000 | 8.5s | write_file |
| long-file | 3 | 1 | 1 | ok | tool-calls | 4,415 | 5 | 0 | 4,410 | 68 | 9,998,000 | 2,000,000 | 1.2s | bash |
| long-file | 4 | 1 | 1 | ok | tool-calls | 4,624 | 5 | 4,410 | 209 | 78 | 10,000,000 | 2,000,000 | 1.3s | glob |
| long-file | 5 | 1 | 1 | ok | tool-calls | 4,723 | 5 | 4,619 | 99 | 62 | 10,000,000 | 2,000,000 | 1.2s | list_directory |
| long-file | 6 | 1 | 1 | ok | tool-calls | 4,841 | 5 | 4,718 | 118 | 69 | 10,000,000 | 2,000,000 | 1.3s | read_file |
| long-file | 7 | 1 | 1 | ok | tool-calls | 4,994 | 5 | 4,836 | 153 | 104 | 10,000,000 | 2,000,000 | 1.5s | read_file |
| long-file | 8 | 1 | 1 | ok | tool-calls | 5,808 | 5 | 4,989 | 814 | 108 | 10,000,000 | 2,000,000 | 1.5s | read_file |
| long-file | 9 | 1 | 1 | ok | stop | 6,267 | 5 | 5,803 | 459 | 229 | 10,000,000 | 2,000,000 | 3.3s |  |
| rename-across-files | 1 | 1 | 1 | ok | tool-calls | 2,840 | 2,840 | 0 | 0 | 124 | 9,999,000 | 2,000,000 | 1.6s | git_status, glob |
| rename-across-files | 2 | 1 | 1 | ok | tool-calls | 3,109 | 3,109 | 0 | 0 | 67 | 9,998,000 | 2,000,000 | 1.2s | grep ✗ |
| rename-across-files | 3 | 1 | 1 | ok | tool-calls | 3,208 | 3,208 | 0 | 0 | 311 | 9,998,000 | 2,000,000 | 2.8s | read_file, read_file, read_file, read_file, read_file, read_file, read_file |
| rename-across-files | 4 | 1 | 1 | ok | tool-calls | 4,523 | 7 | 0 | 4,516 | 1,339 | 9,997,000 | 1,999,000 | 9.7s | edit_file, edit_file, edit_file, edit_file, edit_file, edit_file, edit_file, edit_file, edit_file |
| rename-across-files | 5 | 1 | 1 | ok | tool-calls | 6,145 | 7 | 4,516 | 1,622 | 276 | 10,000,000 | 2,000,000 | 2.6s | read_file, read_file, read_file, read_file, read_file, read_file |
| rename-across-files | 6 | 1 | 1 | ok | tool-calls | 7,288 | 7 | 6,138 | 1,143 | 622 | 10,000,000 | 1,999,000 | 4.9s | edit_file, edit_file, edit_file |
| rename-across-files | 7 | 1 | 1 | ok | tool-calls | 8,013 | 7 | 7,281 | 725 | 197 | 10,000,000 | 2,000,000 | 2.2s | read_file, read_file, read_file, bash |
| rename-across-files | 8 | 1 | 1 | ok | tool-calls | 8,817 | 7 | 8,006 | 804 | 67 | 10,000,000 | 2,000,000 | 1.2s | bash |
| rename-across-files | 9 | 1 | 1 | ok | tool-calls | 9,027 | 5 | 8,810 | 212 | 151 | 10,000,000 | 2,000,000 | 1.9s | bash |
| rename-across-files | 10 | 1 | 1 | ok | tool-calls | 9,219 | 5 | 9,022 | 192 | 276 | 10,000,000 | 2,000,000 | 2.5s | read_file, read_file, read_file, read_file, read_file, read_file |
| rename-across-files | 11 | 1 | 1 | ok | stop | 10,370 | 7 | 9,214 | 1,149 | 210 | 10,000,000 | 2,000,000 | 2.7s |  |
| shapes-perimeter | 1 | 1 | 1 | ok | tool-calls | 2,906 | 2,906 | 0 | 0 | 115 | 9,999,000 | 2,000,000 | 1.4s | list_directory, list_directory |
| shapes-perimeter | 2 | 1 | 1 | ok | tool-calls | 3,260 | 3,260 | 0 | 0 | 291 | 9,998,000 | 2,000,000 | 1.9s | read_file, read_file, read_file, read_file, read_file, read_file |
| shapes-perimeter | 3 | 1 | 1 | ok | tool-calls | 3,993 | 3,993 | 0 | 0 | 73 | 9,997,000 | 2,000,000 | 1.1s | read_file ✗ |
| shapes-perimeter | 4 | 1 | 1 | ok | tool-calls | 4,158 | 7 | 0 | 4,151 | 62 | 9,997,000 | 2,000,000 | 1.1s | list_directory |
| shapes-perimeter | 5 | 1 | 1 | ok | tool-calls | 4,259 | 5 | 4,151 | 103 | 72 | 10,000,000 | 2,000,000 | 0.9s | read_file |
| shapes-perimeter | 6 | 1 | 1 | ok | tool-calls | 4,560 | 5 | 4,254 | 301 | 71 | 10,000,000 | 2,000,000 | 0.9s | read_file |
| shapes-perimeter | 7 | 1 | 1 | ok | tool-calls | 4,748 | 5 | 4,555 | 188 | 1,171 | 10,000,000 | 1,999,000 | 6.2s | edit_file, edit_file, edit_file, edit_file, edit_file, edit_file |
| shapes-perimeter | 8 | 1 | 1 | ok | tool-calls | 6,112 | 7 | 4,743 | 1,362 | 283 | 10,000,000 | 2,000,000 | 2.6s | write_file |
| shapes-perimeter | 9 | 1 | 1 | ok | tool-calls | 6,414 | 5 | 6,105 | 304 | 118 | 10,000,000 | 2,000,000 | 1.8s | bash |
| shapes-perimeter | 10 | 1 | 1 | ok | tool-calls | 6,625 | 5 | 6,409 | 211 | 75 | 10,000,000 | 2,000,000 | 1.0s | read_file |
| shapes-perimeter | 11 | 1 | 1 | ok | tool-calls | 6,750 | 5 | 6,620 | 125 | 139 | 10,000,000 | 2,000,000 | 1.4s | edit_file |
| shapes-perimeter | 12 | 1 | 1 | ok | tool-calls | 6,906 | 5 | 6,745 | 156 | 125 | 10,000,000 | 2,000,000 | 1.2s | bash |
| shapes-perimeter | 13 | 1 | 1 | ok | tool-calls | 7,124 | 5 | 6,901 | 218 | 79 | 10,000,000 | 2,000,000 | 1.3s | read_file |
| shapes-perimeter | 14 | 1 | 1 | ok | tool-calls | 7,284 | 5 | 7,119 | 160 | 67 | 10,000,000 | 2,000,000 | 1.0s | read_file |
| shapes-perimeter | 15 | 1 | 1 | ok | stop | 7,411 | 5 | 7,279 | 127 | 281 | 10,000,000 | 2,000,000 | 2.6s |  |

</details>

## 2026-12-10 · `ca3e5e0`

Command: `bun run eval --model claude-haiku-4-5`

| Model | Max output | Passed | Input tokens | Uncached input | Output tokens | Cost (USD) | Wall time | 429s | `length` stops |
| ----- | ---------- | ------ | ------------ | -------------- | ------------- | ---------- | --------- | ---- | -------------- |
| claude-haiku-4-5 | 64,000 | 5/5 (100%) | 273,645 | 67,362 | 9,754 | $0.17 | 1m 43s | 0 | 0 |

<details><summary>claude-haiku-4-5, max output 64,000: tasks and per-request data</summary>

| Task | Passed | Requests (model calls) | Tool calls (failed) | 429s | Wall time | Error |
| ---- | ------ | ---------------------- | ------------------- | ---- | --------- | ----- |
| config-question | yes | 9 (9) | 11 (1) | 0 | 11.1s |  |
| fix-failing-test | yes | 6 (6) | 5 (0) | 0 | 11.2s |  |
| long-file | yes | 9 (9) | 8 (0) | 0 | 19.0s |  |
| rename-across-files | yes | 13 (13) | 34 (1) | 0 | 32.8s |  |
| shapes-perimeter | yes | 20 (20) | 26 (1) | 0 | 29.0s |  |

| Task | Request | Step | Attempt | Outcome | Finish | Input | Uncached input | Cache read | Cache write | Output | Input remaining | Output remaining | Time | Tool calls (✗ failed) |
| ---- | ------- | ---- | ------- | ------- | ------ | ----- | -------------- | ---------- | ----------- | ------ | --------------- | ---------------- | ---- | --------------------- |
| config-question | 1 | 1 | 1 | ok | tool-calls | 2,069 | 2,069 | 0 | 0 | 118 | 9,999,000 | 2,000,000 | 1.6s | list_directory ✗, glob |
| config-question | 2 | 1 | 1 | ok | tool-calls | 2,267 | 2,267 | 0 | 0 | 60 | 9,999,000 | 2,000,000 | 1.1s | list_directory |
| config-question | 3 | 1 | 1 | ok | tool-calls | 2,398 | 2,398 | 0 | 0 | 55 | 9,999,000 | 2,000,000 | 1.0s | read_file |
| config-question | 4 | 1 | 1 | ok | tool-calls | 2,544 | 2,544 | 0 | 0 | 67 | 9,999,000 | 2,000,000 | 1.0s | read_file |
| config-question | 5 | 1 | 1 | ok | tool-calls | 2,678 | 2,678 | 0 | 0 | 61 | 9,998,000 | 2,000,000 | 1.0s | list_directory |
| config-question | 6 | 1 | 1 | ok | tool-calls | 2,809 | 2,809 | 0 | 0 | 57 | 9,998,000 | 2,000,000 | 1.0s | read_file |
| config-question | 7 | 1 | 1 | ok | tool-calls | 2,969 | 2,969 | 0 | 0 | 64 | 9,998,000 | 2,000,000 | 1.0s | list_directory |
| config-question | 8 | 1 | 1 | ok | tool-calls | 3,100 | 3,100 | 0 | 0 | 143 | 9,998,000 | 2,000,000 | 1.6s | read_file, read_file, read_file |
| config-question | 9 | 1 | 1 | ok | stop | 3,683 | 3,683 | 0 | 0 | 99 | 9,997,000 | 2,000,000 | 1.7s |  |
| fix-failing-test | 1 | 1 | 1 | ok | tool-calls | 2,823 | 2,823 | 0 | 0 | 71 | 9,999,000 | 2,000,000 | 1.1s | bash |
| fix-failing-test | 2 | 1 | 1 | ok | tool-calls | 3,490 | 3,490 | 0 | 0 | 75 | 9,998,000 | 2,000,000 | 1.2s | read_file |
| fix-failing-test | 3 | 1 | 1 | ok | tool-calls | 3,763 | 3,763 | 0 | 0 | 68 | 9,998,000 | 2,000,000 | 1.2s | read_file |
| fix-failing-test | 4 | 1 | 1 | ok | tool-calls | 3,919 | 3,919 | 0 | 0 | 389 | 9,997,000 | 2,000,000 | 3.8s | edit_file |
| fix-failing-test | 5 | 1 | 1 | ok | tool-calls | 4,325 | 5 | 0 | 4,320 | 70 | 9,997,000 | 2,000,000 | 1.2s | bash |
| fix-failing-test | 6 | 1 | 1 | ok | stop | 4,488 | 5 | 4,320 | 163 | 225 | 10,000,000 | 2,000,000 | 2.6s |  |
| long-file | 1 | 1 | 1 | ok | tool-calls | 2,874 | 2,874 | 0 | 0 | 76 | 9,999,000 | 2,000,000 | 1.3s | read_file |
| long-file | 2 | 1 | 1 | ok | tool-calls | 3,025 | 3,025 | 0 | 0 | 1,222 | 9,998,000 | 1,999,000 | 8.5s | write_file |
| long-file | 3 | 1 | 1 | ok | tool-calls | 4,267 | 5 | 0 | 4,262 | 66 | 9,998,000 | 2,000,000 | 1.3s | bash |
| long-file | 4 | 1 | 1 | ok | tool-calls | 4,475 | 5 | 4,262 | 208 | 79 | 10,000,000 | 2,000,000 | 1.4s | glob |
| long-file | 5 | 1 | 1 | ok | tool-calls | 4,575 | 5 | 4,470 | 100 | 66 | 10,000,000 | 2,000,000 | 1.1s | list_directory |
| long-file | 6 | 1 | 1 | ok | tool-calls | 4,697 | 5 | 4,570 | 122 | 55 | 10,000,000 | 2,000,000 | 1.0s | read_file |
| long-file | 7 | 1 | 1 | ok | tool-calls | 4,836 | 5 | 4,692 | 139 | 53 | 10,000,000 | 2,000,000 | 0.9s | list_directory |
| long-file | 8 | 1 | 1 | ok | tool-calls | 4,957 | 5 | 4,831 | 121 | 75 | 10,000,000 | 2,000,000 | 1.1s | read_file |
| long-file | 9 | 1 | 1 | ok | stop | 5,084 | 5 | 4,952 | 127 | 153 | 10,000,000 | 2,000,000 | 2.3s |  |
| rename-across-files | 1 | 1 | 1 | ok | tool-calls | 2,840 | 2,840 | 0 | 0 | 135 | 9,999,000 | 2,000,000 | 1.5s | bash |
| rename-across-files | 2 | 1 | 1 | ok | tool-calls | 3,067 | 3,067 | 0 | 0 | 67 | 9,998,000 | 2,000,000 | 1.1s | grep ✗ |
| rename-across-files | 3 | 1 | 1 | ok | tool-calls | 3,166 | 3,166 | 0 | 0 | 96 | 9,998,000 | 2,000,000 | 1.3s | bash |
| rename-across-files | 4 | 1 | 1 | ok | tool-calls | 3,585 | 3,585 | 0 | 0 | 369 | 9,998,000 | 2,000,000 | 3.3s | read_file, read_file, read_file, read_file, read_file, read_file |
| rename-across-files | 5 | 1 | 1 | ok | tool-calls | 4,807 | 7 | 0 | 4,800 | 1,081 | 9,997,000 | 1,999,000 | 8.0s | edit_file, edit_file, edit_file, edit_file, edit_file, edit_file, edit_file, edit_file, edit_file |
| rename-across-files | 6 | 1 | 1 | ok | tool-calls | 6,171 | 7 | 4,800 | 1,364 | 112 | 10,000,000 | 2,000,000 | 1.5s | bash |
| rename-across-files | 7 | 1 | 1 | ok | tool-calls | 6,415 | 5 | 6,164 | 246 | 159 | 10,000,000 | 2,000,000 | 2.1s | read_file, read_file, read_file |
| rename-across-files | 8 | 1 | 1 | ok | tool-calls | 7,106 | 7 | 6,410 | 689 | 394 | 10,000,000 | 2,000,000 | 3.5s | edit_file, edit_file, edit_file |
| rename-across-files | 9 | 1 | 1 | ok | tool-calls | 7,603 | 7 | 7,099 | 497 | 100 | 10,000,000 | 2,000,000 | 1.5s | bash |
| rename-across-files | 10 | 1 | 1 | ok | tool-calls | 7,737 | 5 | 7,596 | 136 | 117 | 10,000,000 | 2,000,000 | 1.5s | bash |
| rename-across-files | 11 | 1 | 1 | ok | tool-calls | 8,199 | 5 | 7,732 | 462 | 72 | 10,000,000 | 2,000,000 | 1.2s | bash |
| rename-across-files | 12 | 1 | 1 | ok | tool-calls | 8,364 | 5 | 8,194 | 165 | 273 | 10,000,000 | 2,000,000 | 2.5s | read_file, read_file, read_file, read_file, read_file, read_file |
| rename-across-files | 13 | 1 | 1 | ok | stop | 9,512 | 7 | 8,359 | 1,146 | 266 | 10,000,000 | 2,000,000 | 3.4s |  |
| shapes-perimeter | 1 | 1 | 1 | ok | tool-calls | 2,906 | 2,906 | 0 | 0 | 119 | 9,999,000 | 2,000,000 | 1.3s | list_directory, read_file |
| shapes-perimeter | 2 | 1 | 1 | ok | tool-calls | 3,233 | 3,233 | 0 | 0 | 290 | 9,998,000 | 2,000,000 | 1.9s | read_file, read_file, read_file, read_file, read_file, read_file |
| shapes-perimeter | 3 | 1 | 1 | ok | tool-calls | 3,965 | 3,965 | 0 | 0 | 73 | 9,998,000 | 2,000,000 | 1.0s | read_file ✗ |
| shapes-perimeter | 4 | 1 | 1 | ok | tool-calls | 4,128 | 7 | 0 | 4,121 | 62 | 9,997,000 | 2,000,000 | 0.8s | list_directory |
| shapes-perimeter | 5 | 1 | 1 | ok | tool-calls | 4,229 | 5 | 4,121 | 103 | 73 | 10,000,000 | 2,000,000 | 0.9s | read_file |
| shapes-perimeter | 6 | 1 | 1 | ok | tool-calls | 4,531 | 5 | 4,224 | 302 | 72 | 10,000,000 | 2,000,000 | 1.0s | read_file |
| shapes-perimeter | 7 | 1 | 1 | ok | tool-calls | 4,720 | 5 | 4,526 | 189 | 212 | 10,000,000 | 2,000,000 | 1.8s | edit_file |
| shapes-perimeter | 8 | 1 | 1 | ok | tool-calls | 4,949 | 5 | 4,715 | 229 | 169 | 10,000,000 | 2,000,000 | 1.4s | edit_file |
| shapes-perimeter | 9 | 1 | 1 | ok | tool-calls | 5,135 | 5 | 4,944 | 186 | 185 | 10,000,000 | 2,000,000 | 1.4s | edit_file |
| shapes-perimeter | 10 | 1 | 1 | ok | tool-calls | 5,337 | 5 | 5,130 | 202 | 205 | 10,000,000 | 2,000,000 | 1.4s | edit_file |
| shapes-perimeter | 11 | 1 | 1 | ok | tool-calls | 5,559 | 5 | 5,332 | 222 | 251 | 10,000,000 | 2,000,000 | 1.8s | edit_file |
| shapes-perimeter | 12 | 1 | 1 | ok | tool-calls | 5,827 | 5 | 5,554 | 268 | 231 | 10,000,000 | 2,000,000 | 1.8s | edit_file |
| shapes-perimeter | 13 | 1 | 1 | ok | tool-calls | 6,075 | 5 | 5,822 | 248 | 276 | 10,000,000 | 2,000,000 | 2.4s | write_file |
| shapes-perimeter | 14 | 1 | 1 | ok | tool-calls | 6,370 | 5 | 6,070 | 295 | 66 | 10,000,000 | 2,000,000 | 1.1s | bash |
| shapes-perimeter | 15 | 1 | 1 | ok | tool-calls | 6,529 | 5 | 6,365 | 159 | 140 | 10,000,000 | 2,000,000 | 1.6s | edit_file |
| shapes-perimeter | 16 | 1 | 1 | ok | tool-calls | 6,686 | 5 | 6,524 | 157 | 71 | 10,000,000 | 2,000,000 | 1.0s | bash |
| shapes-perimeter | 17 | 1 | 1 | ok | tool-calls | 6,850 | 5 | 6,681 | 164 | 69 | 10,000,000 | 2,000,000 | 1.0s | read_file |
| shapes-perimeter | 18 | 1 | 1 | ok | tool-calls | 6,979 | 5 | 6,845 | 129 | 122 | 10,000,000 | 2,000,000 | 1.3s | read_file, read_file |
| shapes-perimeter | 19 | 1 | 1 | ok | tool-calls | 7,321 | 7 | 6,974 | 340 | 72 | 10,000,000 | 2,000,000 | 0.9s | read_file |
| shapes-perimeter | 20 | 1 | 1 | ok | stop | 7,629 | 5 | 7,314 | 310 | 288 | 10,000,000 | 2,000,000 | 2.7s |  |

</details>

## 2026-12-10 · `ca3e5e0`

Command: `bun run eval --model claude-sonnet-4-6`

| Model | Max output | Passed | Input tokens | Uncached input | Output tokens | Cost (USD) | Wall time | 429s | `length` stops |
| ----- | ---------- | ------ | ------------ | -------------- | ------------- | ---------- | --------- | ---- | -------------- |
| claude-sonnet-4-6 | 128,000 | 5/5 (100%) | 183,771 | 48 | 11,758 | $0.30 | 2m 46s | 0 | 0 |

<details><summary>claude-sonnet-4-6, max output 128,000: tasks and per-request data</summary>

| Task | Passed | Requests (model calls) | Tool calls (failed) | 429s | Wall time | Error |
| ---- | ------ | ---------------------- | ------------------- | ---- | --------- | ----- |
| config-question | yes | 4 (4) | 7 (0) | 0 | 10.7s |  |
| fix-failing-test | yes | 7 (7) | 9 (0) | 0 | 22.5s |  |
| long-file | yes | 9 (9) | 13 (0) | 0 | 56.2s |  |
| rename-across-files | yes | 6 (6) | 18 (1) | 0 | 33.2s |  |
| shapes-perimeter | yes | 12 (12) | 25 (0) | 0 | 43.0s |  |

| Task | Request | Step | Attempt | Outcome | Finish | Input | Uncached input | Cache read | Cache write | Output | Input remaining | Output remaining | Time | Tool calls (✗ failed) |
| ---- | ------- | ---- | ------- | ------- | ------ | ----- | -------------- | ---------- | ----------- | ------ | --------------- | ---------------- | ---- | --------------------- |
| config-question | 1 | 1 | 1 | ok | tool-calls | 2,070 | 3 | 2,067 | 0 | 132 | 10,000,000 | 2,000,000 | 2.6s | glob, git_status |
| config-question | 2 | 1 | 1 | ok | tool-calls | 2,346 | 1 | 2,067 | 278 | 181 | 10,000,000 | 2,000,000 | 2.0s | read_file, read_file, read_file, read_file |
| config-question | 3 | 1 | 1 | ok | tool-calls | 3,012 | 1 | 2,345 | 666 | 59 | 10,000,000 | 2,000,000 | 1.0s | read_file |
| config-question | 4 | 1 | 1 | ok | stop | 3,209 | 1 | 3,011 | 197 | 252 | 10,000,000 | 2,000,000 | 5.1s |  |
| fix-failing-test | 1 | 1 | 1 | ok | tool-calls | 2,824 | 3 | 2,821 | 0 | 118 | 10,000,000 | 2,000,000 | 1.9s | list_directory, git_status |
| fix-failing-test | 2 | 1 | 1 | ok | tool-calls | 3,076 | 1 | 2,821 | 254 | 91 | 10,000,000 | 2,000,000 | 1.3s | list_directory, read_file |
| fix-failing-test | 3 | 1 | 1 | ok | tool-calls | 3,347 | 1 | 3,075 | 271 | 101 | 10,000,000 | 2,000,000 | 1.4s | read_file, read_file |
| fix-failing-test | 4 | 1 | 1 | ok | tool-calls | 3,773 | 1 | 3,346 | 426 | 98 | 10,000,000 | 2,000,000 | 1.6s | bash |
| fix-failing-test | 5 | 1 | 1 | ok | tool-calls | 4,471 | 1 | 3,772 | 698 | 701 | 10,000,000 | 1,999,000 | 10.0s | edit_file |
| fix-failing-test | 6 | 1 | 1 | ok | tool-calls | 5,189 | 1 | 4,470 | 718 | 66 | 10,000,000 | 2,000,000 | 1.2s | bash |
| fix-failing-test | 7 | 1 | 1 | ok | stop | 5,348 | 1 | 5,188 | 159 | 238 | 10,000,000 | 2,000,000 | 5.0s |  |
| long-file | 1 | 1 | 1 | ok | tool-calls | 2,875 | 3 | 2,872 | 0 | 138 | 10,000,000 | 2,000,000 | 2.6s | list_directory, glob |
| long-file | 2 | 1 | 1 | ok | tool-calls | 3,139 | 1 | 2,872 | 266 | 135 | 10,000,000 | 2,000,000 | 1.7s | read_file, read_file, read_file |
| long-file | 3 | 1 | 1 | ok | tool-calls | 3,537 | 1 | 3,138 | 398 | 134 | 10,000,000 | 2,000,000 | 2.4s | glob, glob |
| long-file | 4 | 1 | 1 | ok | tool-calls | 3,748 | 1 | 3,536 | 211 | 161 | 10,000,000 | 2,000,000 | 2.2s | glob, bash |
| long-file | 5 | 1 | 1 | ok | tool-calls | 3,999 | 1 | 3,747 | 251 | 2,312 | 10,000,000 | 2,000,000 | 23.9s | write_file |
| long-file | 6 | 1 | 1 | ok | tool-calls | 6,331 | 1 | 3,998 | 2,332 | 57 | 10,000,000 | 2,000,000 | 1.2s | bash |
| long-file | 7 | 1 | 1 | ok | tool-calls | 6,529 | 1 | 6,330 | 198 | 315 | 10,000,000 | 2,000,000 | 6.4s | bash |
| long-file | 8 | 1 | 1 | ok | tool-calls | 8,157 | 1 | 6,528 | 1,628 | 465 | 10,000,000 | 2,000,000 | 7.3s | bash |
| long-file | 9 | 1 | 1 | ok | stop | 8,861 | 1 | 8,156 | 704 | 342 | 10,000,000 | 2,000,000 | 8.3s |  |
| rename-across-files | 1 | 1 | 1 | ok | tool-calls | 2,841 | 3 | 2,838 | 0 | 123 | 10,000,000 | 2,000,000 | 2.2s | git_status, grep ✗ |
| rename-across-files | 2 | 1 | 1 | ok | tool-calls | 3,064 | 1 | 2,838 | 225 | 122 | 10,000,000 | 2,000,000 | 1.5s | bash, list_directory |
| rename-across-files | 3 | 1 | 1 | ok | tool-calls | 5,073 | 1 | 3,063 | 2,009 | 571 | 9,999,000 | 1,999,000 | 8.4s | read_file, read_file, read_file, read_file, read_file, read_file |
| rename-across-files | 4 | 1 | 1 | ok | tool-calls | 6,497 | 1 | 5,072 | 1,424 | 1,286 | 10,000,000 | 2,000,000 | 12.9s | edit_file, edit_file, edit_file, edit_file, edit_file, edit_file |
| rename-across-files | 5 | 1 | 1 | ok | tool-calls | 7,976 | 1 | 6,496 | 1,479 | 152 | 10,000,000 | 2,000,000 | 3.0s | bash, bash |
| rename-across-files | 6 | 1 | 1 | ok | stop | 8,298 | 1 | 7,975 | 322 | 239 | 10,000,000 | 2,000,000 | 5.0s |  |
| shapes-perimeter | 1 | 1 | 1 | ok | tool-calls | 2,907 | 3 | 2,904 | 0 | 136 | 10,000,000 | 2,000,000 | 2.1s | list_directory, glob |
| shapes-perimeter | 2 | 1 | 1 | ok | tool-calls | 3,237 | 1 | 2,904 | 332 | 276 | 10,000,000 | 2,000,000 | 2.7s | read_file, read_file, read_file, read_file, read_file, read_file |
| shapes-perimeter | 3 | 1 | 1 | ok | tool-calls | 3,955 | 1 | 3,236 | 718 | 92 | 10,000,000 | 2,000,000 | 1.4s | read_file, list_directory |
| shapes-perimeter | 4 | 1 | 1 | ok | tool-calls | 4,175 | 1 | 3,954 | 220 | 97 | 10,000,000 | 2,000,000 | 1.3s | read_file, read_file |
| shapes-perimeter | 5 | 1 | 1 | ok | tool-calls | 4,624 | 1 | 4,174 | 449 | 105 | 10,000,000 | 2,000,000 | 2.1s | glob |
| shapes-perimeter | 6 | 1 | 1 | ok | tool-calls | 4,811 | 1 | 4,623 | 187 | 57 | 10,000,000 | 2,000,000 | 0.9s | read_file |
| shapes-perimeter | 7 | 1 | 1 | ok | tool-calls | 4,985 | 1 | 4,810 | 174 | 1,374 | 10,000,000 | 2,000,000 | 14.3s | edit_file, edit_file, edit_file, edit_file, edit_file, edit_file |
| shapes-perimeter | 8 | 1 | 1 | ok | tool-calls | 6,552 | 1 | 4,984 | 1,567 | 393 | 10,000,000 | 2,000,000 | 6.2s | write_file |
| shapes-perimeter | 9 | 1 | 1 | ok | tool-calls | 6,964 | 1 | 6,551 | 412 | 57 | 10,000,000 | 2,000,000 | 1.1s | bash |
| shapes-perimeter | 10 | 1 | 1 | ok | tool-calls | 7,114 | 1 | 6,963 | 150 | 148 | 10,000,000 | 2,000,000 | 2.4s | edit_file |
| shapes-perimeter | 11 | 1 | 1 | ok | tool-calls | 7,279 | 1 | 7,113 | 165 | 109 | 10,000,000 | 2,000,000 | 1.9s | bash, read_file |
| shapes-perimeter | 12 | 1 | 1 | ok | stop | 7,578 | 1 | 7,278 | 299 | 325 | 10,000,000 | 2,000,000 | 6.4s |  |

</details>

## 2026-12-10 · `ca3e5e0`

Command: `bun run eval --model claude-sonnet-4-6`

| Model | Max output | Passed | Input tokens | Uncached input | Output tokens | Cost (USD) | Wall time | 429s | `length` stops |
| ----- | ---------- | ------ | ------------ | -------------- | ------------- | ---------- | --------- | ---- | -------------- |
| claude-sonnet-4-6 | 128,000 | 5/5 (100%) | 184,687 | 48 | 11,731 | $0.29 | 2m 45s | 0 | 0 |

<details><summary>claude-sonnet-4-6, max output 128,000: tasks and per-request data</summary>

| Task | Passed | Requests (model calls) | Tool calls (failed) | 429s | Wall time | Error |
| ---- | ------ | ---------------------- | ------------------- | ---- | --------- | ----- |
| config-question | yes | 3 (3) | 7 (0) | 0 | 9.9s |  |
| fix-failing-test | yes | 8 (8) | 10 (0) | 0 | 33.0s |  |
| long-file | yes | 7 (7) | 10 (0) | 0 | 40.7s |  |
| rename-across-files | yes | 8 (8) | 21 (1) | 0 | 36.6s |  |
| shapes-perimeter | yes | 12 (12) | 25 (0) | 0 | 44.5s |  |

| Task | Request | Step | Attempt | Outcome | Finish | Input | Uncached input | Cache read | Cache write | Output | Input remaining | Output remaining | Time | Tool calls (✗ failed) |
| ---- | ------- | ---- | ------- | ------- | ------ | ----- | -------------- | ---------- | ----------- | ------ | --------------- | ---------------- | ---- | --------------------- |
| config-question | 1 | 1 | 1 | ok | tool-calls | 2,070 | 3 | 2,067 | 0 | 165 | 10,000,000 | 2,000,000 | 2.8s | list_directory, glob |
| config-question | 2 | 1 | 1 | ok | tool-calls | 2,411 | 1 | 2,067 | 343 | 223 | 10,000,000 | 2,000,000 | 2.5s | read_file, read_file, read_file, read_file, read_file |
| config-question | 3 | 1 | 1 | ok | stop | 3,270 | 1 | 2,410 | 859 | 234 | 10,000,000 | 2,000,000 | 4.6s |  |
| fix-failing-test | 1 | 1 | 1 | ok | tool-calls | 2,824 | 3 | 2,821 | 0 | 118 | 10,000,000 | 2,000,000 | 1.9s | list_directory, git_status |
| fix-failing-test | 2 | 1 | 1 | ok | tool-calls | 3,076 | 1 | 3,075 | 0 | 91 | 10,000,000 | 2,000,000 | 1.3s | list_directory, read_file |
| fix-failing-test | 3 | 1 | 1 | ok | tool-calls | 3,347 | 1 | 3,346 | 0 | 101 | 10,000,000 | 2,000,000 | 1.4s | read_file, read_file |
| fix-failing-test | 4 | 1 | 1 | ok | tool-calls | 3,773 | 1 | 3,772 | 0 | 1,008 | 10,000,000 | 2,000,000 | 13.6s | bash |
| fix-failing-test | 5 | 1 | 1 | ok | tool-calls | 5,377 | 1 | 3,772 | 1,604 | 436 | 10,000,000 | 2,000,000 | 7.5s | edit_file |
| fix-failing-test | 6 | 1 | 1 | ok | tool-calls | 5,830 | 1 | 5,376 | 453 | 71 | 10,000,000 | 2,000,000 | 1.5s | read_file |
| fix-failing-test | 7 | 1 | 1 | ok | tool-calls | 6,043 | 1 | 5,829 | 213 | 57 | 10,000,000 | 2,000,000 | 1.1s | bash |
| fix-failing-test | 8 | 1 | 1 | ok | stop | 6,193 | 1 | 6,042 | 150 | 209 | 10,000,000 | 2,000,000 | 4.3s |  |
| long-file | 1 | 1 | 1 | ok | tool-calls | 2,875 | 3 | 2,872 | 0 | 138 | 10,000,000 | 2,000,000 | 2.6s | list_directory, glob |
| long-file | 2 | 1 | 1 | ok | tool-calls | 3,139 | 1 | 3,138 | 0 | 135 | 10,000,000 | 2,000,000 | 1.7s | read_file, read_file, read_file |
| long-file | 3 | 1 | 1 | ok | tool-calls | 3,537 | 1 | 3,536 | 0 | 133 | 10,000,000 | 2,000,000 | 2.0s | glob, glob |
| long-file | 4 | 1 | 1 | ok | tool-calls | 3,747 | 1 | 3,536 | 210 | 2,006 | 10,000,000 | 1,999,000 | 18.6s | write_file |
| long-file | 5 | 1 | 1 | ok | tool-calls | 5,773 | 1 | 3,746 | 2,026 | 57 | 10,000,000 | 2,000,000 | 1.5s | bash |
| long-file | 6 | 1 | 1 | ok | tool-calls | 5,970 | 1 | 5,772 | 197 | 332 | 10,000,000 | 2,000,000 | 6.6s | bash |
| long-file | 7 | 1 | 1 | ok | stop | 7,616 | 1 | 5,969 | 1,646 | 293 | 10,000,000 | 2,000,000 | 7.6s |  |
| rename-across-files | 1 | 1 | 1 | ok | tool-calls | 2,841 | 3 | 2,838 | 0 | 118 | 10,000,000 | 2,000,000 | 2.2s | git_status, glob |
| rename-across-files | 2 | 1 | 1 | ok | tool-calls | 3,104 | 1 | 2,838 | 265 | 351 | 10,000,000 | 2,000,000 | 3.7s | read_file, read_file, read_file, read_file, read_file, read_file, read_file, read_file |
| rename-across-files | 3 | 1 | 1 | ok | tool-calls | 4,556 | 1 | 3,103 | 1,452 | 1,486 | 10,000,000 | 1,999,000 | 15.6s | edit_file, edit_file, edit_file, edit_file, edit_file, edit_file |
| rename-across-files | 4 | 1 | 1 | ok | tool-calls | 6,235 | 1 | 4,555 | 1,679 | 94 | 10,000,000 | 2,000,000 | 2.6s | grep ✗ |
| rename-across-files | 5 | 1 | 1 | ok | tool-calls | 6,361 | 1 | 6,234 | 126 | 72 | 10,000,000 | 2,000,000 | 1.4s | bash |
| rename-across-files | 6 | 1 | 1 | ok | tool-calls | 6,508 | 1 | 6,360 | 147 | 239 | 10,000,000 | 2,000,000 | 3.6s | edit_file |
| rename-across-files | 7 | 1 | 1 | ok | tool-calls | 6,764 | 1 | 6,507 | 256 | 120 | 10,000,000 | 2,000,000 | 2.1s | bash, bash |
| rename-across-files | 8 | 1 | 1 | ok | stop | 7,052 | 1 | 6,763 | 288 | 202 | 10,000,000 | 2,000,000 | 5.2s |  |
| shapes-perimeter | 1 | 1 | 1 | ok | tool-calls | 2,907 | 3 | 2,904 | 0 | 136 | 10,000,000 | 2,000,000 | 2.2s | list_directory, glob |
| shapes-perimeter | 2 | 1 | 1 | ok | tool-calls | 3,237 | 1 | 3,236 | 0 | 276 | 10,000,000 | 2,000,000 | 2.7s | read_file, read_file, read_file, read_file, read_file, read_file |
| shapes-perimeter | 3 | 1 | 1 | ok | tool-calls | 3,955 | 1 | 3,954 | 0 | 93 | 10,000,000 | 2,000,000 | 1.3s | read_file, glob |
| shapes-perimeter | 4 | 1 | 1 | ok | tool-calls | 4,164 | 1 | 3,954 | 209 | 97 | 10,000,000 | 2,000,000 | 1.3s | read_file, read_file |
| shapes-perimeter | 5 | 1 | 1 | ok | tool-calls | 4,613 | 1 | 4,163 | 449 | 91 | 10,000,000 | 2,000,000 | 1.5s | glob |
| shapes-perimeter | 6 | 1 | 1 | ok | tool-calls | 4,786 | 1 | 4,612 | 173 | 57 | 10,000,000 | 2,000,000 | 1.0s | read_file |
| shapes-perimeter | 7 | 1 | 1 | ok | tool-calls | 4,960 | 1 | 4,785 | 174 | 1,454 | 10,000,000 | 1,999,000 | 16.8s | edit_file, edit_file, edit_file, edit_file, edit_file, edit_file |
| shapes-perimeter | 8 | 1 | 1 | ok | tool-calls | 6,607 | 1 | 4,959 | 1,647 | 399 | 10,000,000 | 2,000,000 | 5.6s | write_file |
| shapes-perimeter | 9 | 1 | 1 | ok | tool-calls | 7,025 | 1 | 6,606 | 418 | 57 | 10,000,000 | 2,000,000 | 1.1s | bash |
| shapes-perimeter | 10 | 1 | 1 | ok | tool-calls | 7,175 | 1 | 7,024 | 150 | 143 | 10,000,000 | 2,000,000 | 2.4s | edit_file |
| shapes-perimeter | 11 | 1 | 1 | ok | tool-calls | 7,335 | 1 | 7,174 | 160 | 106 | 10,000,000 | 2,000,000 | 1.8s | bash, read_file |
| shapes-perimeter | 12 | 1 | 1 | ok | stop | 7,631 | 1 | 7,334 | 296 | 333 | 10,000,000 | 2,000,000 | 6.6s |  |

</details>

## 2026-12-11 · `680d056`

Command: `bun run eval`

Day 3 check, Haiku only: provider-aware system prompt plus project context (the eval sends the environment block and any instruction files in the task, without the user's own files). Day 2 mean for comparison: 5/5 at $0.17. `rename-across-files` passed although its 5th request hung for 2 minutes and then failed with `ECONNRESET`: the edits had already landed. The retry policy doesn't cover connection errors (backlog item 14 in `docs/next_level.md`).

| Model | Max output | Passed | Input tokens | Uncached input | Output tokens | Cost (USD) | Wall time | 429s | `length` stops |
| ----- | ---------- | ------ | ------------ | -------------- | ------------- | ---------- | --------- | ---- | -------------- |
| claude-haiku-4-5 | 64,000 | 5/5 (100%) | 150,004 | 41,088 | 8,170 | $0.12 | 3m 27s | 0 | 0 |

<details><summary>claude-haiku-4-5, max output 64,000: tasks and per-request data</summary>

| Task | Passed | Requests (model calls) | Tool calls (failed) | 429s | Wall time | Error |
| ---- | ------ | ---------------------- | ------------------- | ---- | --------- | ----- |
| config-question | yes | 5 (5) | 8 (0) | 0 | 6.3s |  |
| fix-failing-test | yes | 4 (4) | 5 (0) | 0 | 8.6s |  |
| long-file | yes | 10 (10) | 9 (0) | 0 | 20.9s |  |
| rename-across-files | yes | 5 (5) | 16 (1) | 0 | 2m 24s | api_error: Cannot connect to API: ECONNRESET: The socket connection was closed unexpectedly. For more information, pass `verbose: true` in the second argument to fetch() |
| shapes-perimeter | yes | 10 (10) | 24 (0) | 0 | 27.0s |  |

| Task | Request | Step | Attempt | Outcome | Finish | Input | Uncached input | Cache read | Cache write | Output | Input remaining | Output remaining | Time | Tool calls (✗ failed) |
| ---- | ------- | ---- | ------- | ------- | ------ | ----- | -------------- | ---------- | ----------- | ------ | --------------- | ---------------- | ---- | --------------------- |
| config-question | 1 | 1 | 1 | ok | tool-calls | 2,178 | 2,178 | 0 | 0 | 117 | 9,999,000 | 2,000,000 | 1.4s | read_file, list_directory |
| config-question | 2 | 1 | 1 | ok | tool-calls | 2,495 | 2,495 | 0 | 0 | 110 | 9,999,000 | 2,000,000 | 1.1s | read_file, read_file |
| config-question | 3 | 1 | 1 | ok | tool-calls | 2,814 | 2,814 | 0 | 0 | 65 | 9,998,000 | 2,000,000 | 1.0s | list_directory |
| config-question | 4 | 1 | 1 | ok | tool-calls | 2,946 | 2,946 | 0 | 0 | 143 | 9,998,000 | 2,000,000 | 1.1s | read_file, read_file, read_file |
| config-question | 5 | 1 | 1 | ok | stop | 3,529 | 3,529 | 0 | 0 | 129 | 9,998,000 | 2,000,000 | 1.6s |  |
| fix-failing-test | 1 | 1 | 1 | ok | tool-calls | 3,084 | 3,084 | 0 | 0 | 205 | 9,998,000 | 2,000,000 | 1.6s | read_file, read_file, bash |
| fix-failing-test | 2 | 1 | 1 | ok | tool-calls | 4,223 | 7 | 0 | 4,216 | 456 | 9,997,000 | 2,000,000 | 3.4s | edit_file |
| fix-failing-test | 3 | 1 | 1 | ok | tool-calls | 4,696 | 5 | 4,216 | 475 | 114 | 10,000,000 | 2,000,000 | 1.2s | bash |
| fix-failing-test | 4 | 1 | 1 | ok | stop | 4,903 | 5 | 4,691 | 207 | 238 | 10,000,000 | 2,000,000 | 2.3s |  |
| long-file | 1 | 1 | 1 | ok | tool-calls | 3,130 | 3,130 | 0 | 0 | 76 | 9,998,000 | 2,000,000 | 1.2s | read_file |
| long-file | 2 | 1 | 1 | ok | tool-calls | 3,281 | 3,281 | 0 | 0 | 1,233 | 9,998,000 | 1,999,000 | 8.5s | write_file |
| long-file | 3 | 1 | 1 | ok | tool-calls | 4,534 | 5 | 0 | 4,529 | 61 | 9,998,000 | 2,000,000 | 1.1s | bash |
| long-file | 4 | 1 | 1 | ok | tool-calls | 4,737 | 5 | 4,529 | 203 | 79 | 10,000,000 | 2,000,000 | 1.3s | glob |
| long-file | 5 | 1 | 1 | ok | tool-calls | 4,837 | 5 | 4,732 | 100 | 70 | 10,000,000 | 2,000,000 | 1.0s | read_file |
| long-file | 6 | 1 | 1 | ok | tool-calls | 4,991 | 5 | 4,832 | 154 | 61 | 10,000,000 | 2,000,000 | 1.1s | list_directory |
| long-file | 7 | 1 | 1 | ok | tool-calls | 5,108 | 5 | 4,986 | 117 | 53 | 10,000,000 | 2,000,000 | 0.9s | list_directory |
| long-file | 8 | 1 | 1 | ok | tool-calls | 5,229 | 5 | 5,103 | 121 | 77 | 10,000,000 | 2,000,000 | 1.3s | read_file |
| long-file | 9 | 1 | 1 | ok | tool-calls | 5,358 | 5 | 5,224 | 129 | 85 | 10,000,000 | 2,000,000 | 1.3s | bash |
| long-file | 10 | 1 | 1 | ok | stop | 5,495 | 5 | 5,353 | 137 | 213 | 10,000,000 | 2,000,000 | 2.9s |  |
| rename-across-files | 1 | 1 | 1 | ok | tool-calls | 3,128 | 3,128 | 0 | 0 | 165 | 9,998,000 | 2,000,000 | 1.4s | read_file, read_file, glob |
| rename-across-files | 2 | 1 | 1 | ok | tool-calls | 3,598 | 3,598 | 0 | 0 | 74 | 9,998,000 | 2,000,000 | 1.0s | grep ✗ |
| rename-across-files | 3 | 1 | 1 | ok | tool-calls | 3,704 | 3,704 | 0 | 0 | 276 | 9,998,000 | 2,000,000 | 1.9s | read_file, read_file, read_file, read_file, read_file, read_file |
| rename-across-files | 4 | 1 | 1 | ok | tool-calls | 4,861 | 7 | 0 | 4,854 | 1,342 | 9,997,000 | 1,999,000 | 17.6s | edit_file, edit_file, edit_file, edit_file, edit_file, edit_file |
| rename-across-files | 5 | - | 1 | error | - | - | - | - | - | - | - | - | 2m 2s |  |
| shapes-perimeter | 1 | 1 | 1 | ok | tool-calls | 3,177 | 3,177 | 0 | 0 | 190 | 9,998,000 | 2,000,000 | 2.2s | read_file, list_directory, read_file, read_file |
| shapes-perimeter | 2 | 1 | 1 | ok | tool-calls | 3,914 | 3,914 | 0 | 0 | 291 | 9,998,000 | 2,000,000 | 2.6s | read_file, read_file, read_file, read_file, read_file, read_file |
| shapes-perimeter | 3 | 1 | 1 | ok | tool-calls | 4,647 | 7 | 0 | 4,640 | 72 | 9,997,000 | 2,000,000 | 1.2s | read_file |
| shapes-perimeter | 4 | 1 | 1 | ok | tool-calls | 4,836 | 5 | 4,640 | 191 | 1,104 | 10,000,000 | 1,999,000 | 8.0s | edit_file, edit_file, edit_file, edit_file, edit_file, edit_file |
| shapes-perimeter | 5 | 1 | 1 | ok | tool-calls | 6,133 | 7 | 4,831 | 1,295 | 273 | 10,000,000 | 2,000,000 | 2.9s | write_file |
| shapes-perimeter | 6 | 1 | 1 | ok | tool-calls | 6,425 | 5 | 6,126 | 294 | 115 | 10,000,000 | 2,000,000 | 2.1s | bash |
| shapes-perimeter | 7 | 1 | 1 | ok | tool-calls | 6,633 | 5 | 6,420 | 208 | 142 | 10,000,000 | 2,000,000 | 1.6s | edit_file |
| shapes-perimeter | 8 | 1 | 1 | ok | tool-calls | 6,792 | 5 | 6,628 | 159 | 117 | 10,000,000 | 2,000,000 | 1.5s | bash |
| shapes-perimeter | 9 | 1 | 1 | ok | tool-calls | 7,002 | 5 | 6,787 | 210 | 158 | 10,000,000 | 2,000,000 | 2.0s | read_file, read_file, read_file |
| shapes-perimeter | 10 | 1 | 1 | ok | stop | 7,586 | 7 | 6,997 | 582 | 266 | 10,000,000 | 2,000,000 | 2.9s |  |

</details>

## 2026-12-12 · `3bdd397`

> `move-module` failed here because the eval runner applied two edits to one
> file at once and tore it, not because of the model. Don't use it as a
> baseline; see `docs/handoffs/day-04.md`.

Command: `bun run eval`

| Model | Max output | Passed | Input tokens | Uncached input | Output tokens | Cost (USD) | Wall time | 429s | `length` stops |
| ----- | ---------- | ------ | ------------ | -------------- | ------------- | ---------- | --------- | ---- | -------------- |
| claude-haiku-4-5 | 64,000 | 7/8 (88%) | 1,689,486 | 56,156 | 40,700 | $0.60 | 7m 7s | 0 | 0 |

<details><summary>claude-haiku-4-5, max output 64,000: tasks and per-request data</summary>

| Task | Passed | Requests (model calls) | Tool calls (failed) | Compactions (failed) | 429s | Wall time | Error |
| ---- | ------ | ---------------------- | ------------------- | -------------------- | ---- | --------- | ----- |
| config-question | yes | 4 (4) | 7 (0) | 0 (0) | 0 | 6.8s |  |
| fix-failing-test | yes | 5 (5) | 6 (0) | 0 (0) | 0 | 11.5s |  |
| long-file | yes | 16 (16) | 17 (0) | 0 (0) | 0 | 38.3s |  |
| move-module | no | 76 (76) | 162 (2) | 2 (0) | 0 | 3m 24s |  |
| multi-turn | yes | 31 (31) | 40 (1) | 0 (0) | 0 | 1m 30s |  |
| rename-across-files | yes | 5 (5) | 17 (0) | 0 (0) | 0 | 18.6s |  |
| shapes-perimeter | yes | 9 (9) | 24 (0) | 0 (0) | 0 | 26.7s |  |
| whitespace-edit | yes | 15 (15) | 18 (3) | 0 (0) | 0 | 30.8s |  |

| Task | Request | Step | Attempt | Outcome | Finish | Input | Uncached input | Cache read | Cache write | Output | Input remaining | Output remaining | Time | Tool calls (✗ failed) |
| ---- | ------- | ---- | ------- | ------- | ------ | ----- | -------------- | ---------- | ----------- | ------ | --------------- | ---------------- | ---- | --------------------- |
| config-question | 1 | 1 | 1 | ok | tool-calls | 2,180 | 2,180 | 0 | 0 | 159 | 9,999,000 | 2,000,000 | 1.9s | read_file, read_file, list_directory |
| config-question | 2 | 1 | 1 | ok | tool-calls | 2,631 | 2,631 | 0 | 0 | 64 | 9,999,000 | 2,000,000 | 1.1s | list_directory |
| config-question | 3 | 1 | 1 | ok | tool-calls | 2,762 | 2,762 | 0 | 0 | 143 | 9,999,000 | 2,000,000 | 1.5s | read_file, read_file, read_file |
| config-question | 4 | 1 | 1 | ok | stop | 3,345 | 3,345 | 0 | 0 | 147 | 9,999,000 | 2,000,000 | 2.3s |  |
| fix-failing-test | 1 | 1 | 1 | ok | tool-calls | 3,085 | 3,085 | 0 | 0 | 155 | 9,999,000 | 2,000,000 | 1.7s | read_file, read_file, read_file |
| fix-failing-test | 2 | 1 | 1 | ok | tool-calls | 3,663 | 3,663 | 0 | 0 | 117 | 9,998,000 | 2,000,000 | 1.9s | bash |
| fix-failing-test | 3 | 1 | 1 | ok | tool-calls | 4,380 | 5 | 0 | 4,375 | 425 | 9,998,000 | 2,000,000 | 3.9s | edit_file |
| fix-failing-test | 4 | 1 | 1 | ok | tool-calls | 4,822 | 5 | 4,375 | 442 | 113 | 9,998,000 | 2,000,000 | 1.4s | bash |
| fix-failing-test | 5 | 1 | 1 | ok | stop | 5,028 | 5 | 4,817 | 206 | 212 | 9,998,000 | 2,000,000 | 2.5s |  |
| long-file | 1 | 1 | 1 | ok | tool-calls | 3,130 | 3,130 | 0 | 0 | 76 | 9,998,000 | 2,000,000 | 1.2s | read_file |
| long-file | 2 | 1 | 1 | ok | tool-calls | 3,281 | 3,281 | 0 | 0 | 1,224 | 9,998,000 | 2,000,000 | 8.5s | write_file |
| long-file | 3 | 1 | 1 | ok | tool-calls | 4,525 | 5 | 0 | 4,520 | 109 | 9,998,000 | 2,000,000 | 1.9s | bash |
| long-file | 4 | 1 | 1 | ok | tool-calls | 4,776 | 5 | 4,520 | 251 | 143 | 9,998,000 | 2,000,000 | 1.6s | glob, glob, read_file |
| long-file | 5 | 1 | 1 | ok | tool-calls | 5,093 | 7 | 4,771 | 315 | 88 | 9,998,000 | 2,000,000 | 1.3s | list_directory |
| long-file | 6 | 1 | 1 | ok | tool-calls | 6,261 | 5 | 5,086 | 1,170 | 93 | 9,998,000 | 2,000,000 | 1.3s | read_file |
| long-file | 7 | 1 | 1 | ok | tool-calls | 6,406 | 5 | 6,256 | 145 | 106 | 9,998,000 | 2,000,000 | 1.4s | read_file |
| long-file | 8 | 1 | 1 | ok | tool-calls | 6,730 | 5 | 6,401 | 324 | 143 | 9,998,000 | 2,000,000 | 2.4s | bash |
| long-file | 9 | 1 | 1 | ok | tool-calls | 8,743 | 5 | 6,725 | 2,013 | 115 | 9,998,000 | 2,000,000 | 2.1s | bash |
| long-file | 10 | 1 | 1 | ok | tool-calls | 9,030 | 5 | 8,738 | 287 | 131 | 9,998,000 | 2,000,000 | 2.1s | edit_file |
| long-file | 11 | 1 | 1 | ok | tool-calls | 9,178 | 5 | 9,025 | 148 | 110 | 9,998,000 | 2,000,000 | 2.0s | bash |
| long-file | 12 | 1 | 1 | ok | tool-calls | 9,340 | 5 | 9,173 | 162 | 195 | 9,998,000 | 2,000,000 | 2.2s | bash |
| long-file | 13 | 1 | 1 | ok | tool-calls | 9,810 | 5 | 9,335 | 470 | 181 | 9,998,000 | 2,000,000 | 2.0s | bash |
| long-file | 14 | 1 | 1 | ok | tool-calls | 10,060 | 5 | 9,805 | 250 | 272 | 9,998,000 | 2,000,000 | 2.9s | bash |
| long-file | 15 | 1 | 1 | ok | tool-calls | 10,374 | 5 | 10,055 | 314 | 131 | 9,998,000 | 2,000,000 | 1.6s | bash |
| long-file | 16 | 1 | 1 | ok | stop | 10,647 | 5 | 10,369 | 273 | 277 | 9,997,000 | 2,000,000 | 3.4s |  |
| move-module | 1 | 1 | 1 | ok | tool-calls | 3,262 | 3,262 | 0 | 0 | 226 | 9,998,000 | 2,000,000 | 1.8s | read_file, read_file, read_file, bash |
| move-module | 2 | 1 | 1 | ok | tool-calls | 4,417 | 7 | 0 | 4,410 | 78 | 9,998,000 | 2,000,000 | 1.2s | grep ✗ |
| move-module | 3 | 1 | 1 | ok | tool-calls | 4,527 | 7 | 4,410 | 110 | 91 | 9,998,000 | 2,000,000 | 1.1s | bash |
| move-module | 4 | 1 | 1 | ok | tool-calls | 6,167 | 5 | 4,520 | 1,642 | 84 | 9,998,000 | 2,000,000 | 1.2s | read_file |
| move-module | 5 | 1 | 1 | ok | tool-calls | 6,379 | 5 | 6,162 | 212 | 73 | 9,998,000 | 2,000,000 | 1.1s | list_directory |
| move-module | 6 | 1 | 1 | ok | tool-calls | 6,510 | 5 | 6,374 | 131 | 70 | 9,998,000 | 2,000,000 | 1.1s | bash |
| move-module | 7 | 1 | 1 | ok | tool-calls | 6,614 | 5 | 6,505 | 104 | 477 | 9,998,000 | 2,000,000 | 4.0s | write_file |
| move-module | 8 | 1 | 1 | ok | tool-calls | 7,110 | 5 | 6,609 | 496 | 157 | 9,998,000 | 2,000,000 | 1.5s | edit_file |
| move-module | 9 | 1 | 1 | ok | tool-calls | 7,284 | 5 | 7,105 | 174 | 272 | 9,998,000 | 2,000,000 | 2.4s | write_file |
| move-module | 10 | 1 | 1 | ok | tool-calls | 7,575 | 5 | 7,279 | 291 | 103 | 9,998,000 | 2,000,000 | 1.2s | bash |
| move-module | 11 | 1 | 1 | ok | tool-calls | 7,712 | 5 | 7,570 | 137 | 81 | 9,998,000 | 2,000,000 | 1.0s | bash |
| move-module | 12 | 1 | 1 | ok | tool-calls | 8,108 | 5 | 7,707 | 396 | 107 | 9,998,000 | 2,000,000 | 1.3s | bash |
| move-module | 13 | 1 | 1 | ok | tool-calls | 8,333 | 5 | 8,103 | 225 | 183 | 9,998,000 | 2,000,000 | 1.5s | read_file, read_file, read_file |
| move-module | 14 | 1 | 1 | ok | tool-calls | 9,214 | 7 | 8,328 | 879 | 685 | 9,998,000 | 2,000,000 | 3.8s | edit_file, edit_file, edit_file, edit_file, edit_file, edit_file |
| move-module | 15 | 1 | 1 | ok | tool-calls | 10,092 | 7 | 9,207 | 878 | 180 | 9,998,000 | 2,000,000 | 1.8s | read_file, read_file, read_file |
| move-module | 16 | 1 | 1 | ok | tool-calls | 10,961 | 7 | 10,085 | 869 | 80 | 9,998,000 | 2,000,000 | 1.1s | read_file |
| move-module | 17 | 1 | 1 | ok | tool-calls | 11,166 | 5 | 10,954 | 207 | 390 | 9,998,000 | 2,000,000 | 2.8s | edit_file, edit_file |
| move-module | 18 | 1 | 1 | ok | tool-calls | 11,629 | 7 | 11,161 | 461 | 80 | 9,998,000 | 2,000,000 | 1.1s | read_file |
| move-module | 19 | 1 | 1 | ok | tool-calls | 11,935 | 5 | 11,622 | 308 | 255 | 9,997,000 | 2,000,000 | 1.9s | edit_file, edit_file |
| move-module | 20 | 1 | 1 | ok | tool-calls | 12,263 | 7 | 11,930 | 326 | 302 | 9,997,000 | 2,000,000 | 2.2s | edit_file, edit_file |
| move-module | 21 | 1 | 1 | ok | tool-calls | 12,638 | 7 | 12,256 | 375 | 319 | 9,997,000 | 2,000,000 | 2.5s | edit_file, edit_file |
| move-module | 22 | 1 | 1 | ok | tool-calls | 13,030 | 7 | 12,631 | 392 | 172 | 9,997,000 | 2,000,000 | 1.5s | read_file, read_file, read_file |
| move-module | 23 | 1 | 1 | ok | tool-calls | 13,947 | 7 | 13,023 | 917 | 1,032 | 9,997,000 | 2,000,000 | 5.4s | edit_file, edit_file, edit_file, edit_file, edit_file, edit_file |
| move-module | 24 | 1 | 1 | ok | tool-calls | 15,172 | 7 | 13,940 | 1,225 | 166 | 9,997,000 | 2,000,000 | 1.5s | read_file, read_file, read_file |
| move-module | 25 | 1 | 1 | ok | tool-calls | 16,092 | 7 | 15,165 | 920 | 1,024 | 9,997,000 | 2,000,000 | 5.2s | edit_file, edit_file, edit_file, edit_file, edit_file, edit_file |
| move-module | 26 | 1 | 1 | ok | tool-calls | 17,309 | 7 | 16,085 | 1,217 | 168 | 9,997,000 | 2,000,000 | 1.5s | read_file, read_file, read_file |
| move-module | 27 | 1 | 1 | ok | tool-calls | 18,160 | 7 | 17,302 | 851 | 902 | 9,997,000 | 2,000,000 | 4.8s | edit_file, edit_file, edit_file, edit_file, edit_file, edit_file |
| move-module | 28 | 1 | 1 | ok | tool-calls | 19,255 | 7 | 18,153 | 1,095 | 164 | 9,996,000 | 2,000,000 | 1.4s | read_file, read_file, read_file |
| move-module | 29 | 1 | 1 | ok | tool-calls | 20,075 | 7 | 19,248 | 820 | 859 | 9,996,000 | 2,000,000 | 4.5s | edit_file, edit_file, edit_file, edit_file, edit_file, edit_file |
| move-module | 30 | 1 | 1 | ok | tool-calls | 8,401 | 7 | 0 | 8,394 | 159 | 9,997,000 | 2,000,000 | 1.7s | read_file, read_file, read_file |
| move-module | 31 | 1 | 1 | ok | tool-calls | 9,267 | 7 | 8,394 | 866 | 963 | 9,997,000 | 2,000,000 | 6.9s | edit_file, edit_file, edit_file, edit_file, edit_file, edit_file |
| move-module | 32 | 1 | 1 | ok | tool-calls | 10,423 | 7 | 9,260 | 1,156 | 155 | 9,997,000 | 2,000,000 | 1.7s | read_file, read_file, read_file |
| move-module | 33 | 1 | 1 | ok | tool-calls | 11,279 | 7 | 10,416 | 856 | 922 | 9,997,000 | 2,000,000 | 6.7s | edit_file, edit_file, edit_file, edit_file, edit_file, edit_file |
| move-module | 34 | 1 | 1 | ok | tool-calls | 12,394 | 7 | 11,272 | 1,115 | 105 | 9,996,000 | 2,000,000 | 1.7s | grep ✗ |
| move-module | 35 | 1 | 1 | ok | tool-calls | 12,531 | 7 | 12,387 | 137 | 89 | 9,996,000 | 2,000,000 | 1.2s | bash |
| move-module | 36 | 1 | 1 | ok | tool-calls | 12,773 | 5 | 12,524 | 244 | 173 | 9,996,000 | 2,000,000 | 1.8s | read_file, read_file, read_file |
| move-module | 37 | 1 | 1 | ok | tool-calls | 13,658 | 7 | 12,768 | 883 | 361 | 9,996,000 | 2,000,000 | 3.2s | edit_file, edit_file, edit_file |
| move-module | 38 | 1 | 1 | ok | tool-calls | 14,122 | 7 | 13,651 | 464 | 155 | 9,996,000 | 2,000,000 | 1.7s | read_file, read_file, read_file |
| move-module | 39 | 1 | 1 | ok | tool-calls | 15,041 | 7 | 14,115 | 919 | 572 | 9,996,000 | 2,000,000 | 4.5s | edit_file, edit_file, edit_file |
| move-module | 40 | 1 | 1 | ok | tool-calls | 15,716 | 7 | 15,034 | 675 | 63 | 9,996,000 | 2,000,000 | 1.0s | read_file |
| move-module | 41 | 1 | 1 | ok | tool-calls | 16,032 | 5 | 15,709 | 318 | 290 | 9,996,000 | 2,000,000 | 3.4s | edit_file |
| move-module | 42 | 1 | 1 | ok | tool-calls | 16,339 | 5 | 16,027 | 307 | 108 | 9,996,000 | 2,000,000 | 1.5s | bash |
| move-module | 43 | 1 | 1 | ok | tool-calls | 16,557 | 5 | 16,334 | 218 | 130 | 9,996,000 | 2,000,000 | 1.6s | read_file, read_file |
| move-module | 44 | 1 | 1 | ok | tool-calls | 17,157 | 7 | 16,552 | 598 | 100 | 9,996,000 | 2,000,000 | 1.5s | read_file |
| move-module | 45 | 1 | 1 | ok | tool-calls | 17,460 | 5 | 17,150 | 305 | 56 | 9,996,000 | 2,000,000 | 1.1s | git_status |
| move-module | 46 | 1 | 1 | ok | tool-calls | 18,193 | 5 | 17,455 | 733 | 112 | 9,996,000 | 2,000,000 | 1.6s | git_diff |
| move-module | 47 | 1 | 1 | ok | tool-calls | 18,521 | 5 | 18,188 | 328 | 143 | 9,996,000 | 2,000,000 | 2.4s | bash |
| move-module | 48 | 1 | 1 | ok | tool-calls | 18,739 | 5 | 18,516 | 218 | 606 | 9,996,000 | 2,000,000 | 4.9s | edit_file, edit_file, edit_file, edit_file, edit_file |
| move-module | 49 | 1 | 1 | ok | tool-calls | 19,508 | 7 | 18,734 | 767 | 111 | 9,996,000 | 2,000,000 | 1.5s | bash |
| move-module | 50 | 1 | 1 | ok | tool-calls | 8,618 | 5 | 0 | 8,613 | 219 | 9,997,000 | 2,000,000 | 2.2s | read_file, read_file, read_file, read_file |
| move-module | 51 | 1 | 1 | ok | tool-calls | 9,775 | 7 | 8,613 | 1,155 | 224 | 9,997,000 | 2,000,000 | 2.3s | read_file, read_file, read_file, read_file |
| move-module | 52 | 1 | 1 | ok | tool-calls | 10,893 | 7 | 9,768 | 1,118 | 90 | 9,997,000 | 2,000,000 | 1.3s | bash |
| move-module | 53 | 1 | 1 | ok | tool-calls | 11,052 | 5 | 10,886 | 161 | 74 | 9,997,000 | 2,000,000 | 1.1s | bash |
| move-module | 54 | 1 | 1 | ok | tool-calls | 11,407 | 5 | 11,047 | 355 | 263 | 9,997,000 | 2,000,000 | 2.8s | bash |
| move-module | 55 | 1 | 1 | ok | tool-calls | 11,704 | 5 | 11,402 | 297 | 74 | 9,997,000 | 2,000,000 | 1.1s | bash |
| move-module | 56 | 1 | 1 | ok | tool-calls | 12,002 | 5 | 11,699 | 298 | 237 | 9,997,000 | 2,000,000 | 2.4s | bash |
| move-module | 57 | 1 | 1 | ok | tool-calls | 12,273 | 5 | 11,997 | 271 | 1,207 | 9,997,000 | 2,000,000 | 9.1s | edit_file, edit_file, edit_file, edit_file, edit_file, edit_file, edit_file, edit_file |
| move-module | 58 | 1 | 1 | ok | tool-calls | 13,733 | 7 | 12,268 | 1,458 | 127 | 9,996,000 | 2,000,000 | 1.8s | bash |
| move-module | 59 | 1 | 1 | ok | tool-calls | 13,903 | 5 | 13,726 | 172 | 86 | 9,996,000 | 2,000,000 | 1.4s | read_file |
| move-module | 60 | 1 | 1 | ok | tool-calls | 14,195 | 5 | 13,898 | 292 | 217 | 9,996,000 | 2,000,000 | 2.1s | edit_file |
| move-module | 61 | 1 | 1 | ok | tool-calls | 14,429 | 5 | 14,190 | 234 | 84 | 9,996,000 | 2,000,000 | 1.6s | read_file |
| move-module | 62 | 1 | 1 | ok | tool-calls | 14,641 | 5 | 14,424 | 212 | 157 | 9,996,000 | 2,000,000 | 1.9s | delete_file, delete_file |
| move-module | 63 | 1 | 1 | ok | tool-calls | 14,869 | 7 | 14,636 | 226 | 76 | 9,996,000 | 2,000,000 | 1.2s | bash |
| move-module | 64 | 1 | 1 | ok | tool-calls | 15,089 | 5 | 14,862 | 222 | 73 | 9,996,000 | 2,000,000 | 1.1s | read_file |
| move-module | 65 | 1 | 1 | ok | tool-calls | 15,496 | 5 | 15,084 | 407 | 73 | 9,996,000 | 2,000,000 | 1.1s | bash |
| move-module | 66 | 1 | 1 | ok | tool-calls | 15,747 | 5 | 15,491 | 251 | 77 | 9,996,000 | 2,000,000 | 1.1s | read_file |
| move-module | 67 | 1 | 1 | ok | tool-calls | 16,053 | 5 | 15,742 | 306 | 82 | 9,996,000 | 2,000,000 | 1.3s | read_file |
| move-module | 68 | 1 | 1 | ok | tool-calls | 16,192 | 5 | 16,048 | 139 | 112 | 9,996,000 | 2,000,000 | 1.9s | bash |
| move-module | 69 | 1 | 1 | ok | tool-calls | 16,397 | 5 | 16,187 | 205 | 123 | 9,996,000 | 2,000,000 | 1.4s | bash |
| move-module | 70 | 1 | 1 | ok | tool-calls | 17,190 | 5 | 16,392 | 793 | 177 | 9,996,000 | 2,000,000 | 1.9s | read_file, read_file, read_file |
| move-module | 71 | 1 | 1 | ok | tool-calls | 18,063 | 7 | 17,185 | 871 | 123 | 9,996,000 | 2,000,000 | 1.7s | bash |
| move-module | 72 | 1 | 1 | ok | tool-calls | 18,220 | 5 | 18,056 | 159 | 76 | 9,996,000 | 2,000,000 | 1.3s | read_file |
| move-module | 73 | 1 | 1 | ok | tool-calls | 18,519 | 5 | 18,215 | 299 | 125 | 9,996,000 | 2,000,000 | 2.0s | bash |
| move-module | 74 | 1 | 1 | ok | tool-calls | 18,737 | 5 | 18,514 | 218 | 83 | 9,996,000 | 2,000,000 | 1.3s | bash |
| move-module | 75 | 1 | 1 | ok | tool-calls | 18,885 | 5 | 18,732 | 148 | 75 | 9,996,000 | 2,000,000 | 1.2s | bash |
| move-module | 76 | 1 | 1 | ok | stop | 19,030 | 5 | 18,880 | 145 | 482 | 9,996,000 | 2,000,000 | 5.6s |  |
| multi-turn | 1 | 1 | 1 | ok | tool-calls | 3,111 | 3,111 | 0 | 0 | 164 | 9,999,000 | 2,000,000 | 1.8s | read_file, read_file, read_file |
| multi-turn | 2 | 1 | 1 | ok | tool-calls | 3,880 | 3,880 | 0 | 0 | 410 | 9,998,000 | 2,000,000 | 3.5s | edit_file, edit_file |
| multi-turn | 3 | 1 | 1 | ok | tool-calls | 4,363 | 7 | 0 | 4,356 | 509 | 9,998,000 | 2,000,000 | 4.2s | edit_file |
| multi-turn | 4 | 1 | 1 | ok | tool-calls | 4,889 | 5 | 4,356 | 528 | 114 | 9,998,000 | 2,000,000 | 1.9s | bash |
| multi-turn | 5 | 1 | 1 | ok | tool-calls | 5,109 | 5 | 4,884 | 220 | 112 | 9,998,000 | 2,000,000 | 1.4s | read_file, read_file |
| multi-turn | 6 | 1 | 1 | ok | tool-calls | 5,944 | 7 | 5,104 | 833 | 118 | 9,998,000 | 2,000,000 | 1.5s | read_file |
| multi-turn | 7 | 1 | 1 | ok | tool-calls | 6,140 | 5 | 5,937 | 198 | 185 | 9,998,000 | 2,000,000 | 2.0s | edit_file |
| multi-turn | 8 | 1 | 1 | ok | tool-calls | 6,342 | 5 | 6,135 | 202 | 115 | 9,998,000 | 2,000,000 | 2.1s | bash |
| multi-turn | 9 | 1 | 1 | ok | tool-calls | 6,563 | 5 | 6,337 | 221 | 70 | 9,998,000 | 2,000,000 | 1.1s | read_file |
| multi-turn | 10 | 1 | 1 | ok | stop | 6,989 | 5 | 6,558 | 426 | 242 | 9,998,000 | 2,000,000 | 2.9s |  |
| multi-turn | 11 | 1 | 1 | ok | tool-calls | 7,268 | 3 | 6,984 | 281 | 82 | 9,998,000 | 2,000,000 | 1.1s | read_file |
| multi-turn | 12 | 1 | 1 | ok | tool-calls | 7,706 | 5 | 7,265 | 436 | 282 | 9,998,000 | 2,000,000 | 2.7s | edit_file |
| multi-turn | 13 | 1 | 1 | ok | tool-calls | 8,005 | 5 | 7,701 | 299 | 73 | 9,998,000 | 2,000,000 | 1.2s | read_file |
| multi-turn | 14 | 1 | 1 | ok | tool-calls | 8,431 | 5 | 8,000 | 426 | 586 | 9,998,000 | 2,000,000 | 4.5s | edit_file ✗ |
| multi-turn | 15 | 1 | 1 | ok | tool-calls | 9,049 | 7 | 8,426 | 616 | 72 | 9,997,000 | 2,000,000 | 1.1s | read_file |
| multi-turn | 16 | 1 | 1 | ok | tool-calls | 9,474 | 5 | 9,042 | 427 | 541 | 9,997,000 | 2,000,000 | 4.2s | edit_file |
| multi-turn | 17 | 1 | 1 | ok | tool-calls | 10,032 | 5 | 9,469 | 558 | 113 | 9,997,000 | 2,000,000 | 2.1s | bash |
| multi-turn | 18 | 1 | 1 | ok | tool-calls | 10,251 | 5 | 10,027 | 219 | 70 | 9,997,000 | 2,000,000 | 1.2s | read_file |
| multi-turn | 19 | 1 | 1 | ok | stop | 10,747 | 5 | 10,246 | 496 | 230 | 9,997,000 | 2,000,000 | 3.0s |  |
| multi-turn | 20 | 1 | 1 | ok | tool-calls | 11,040 | 3 | 10,742 | 295 | 136 | 9,997,000 | 2,000,000 | 1.7s | read_file, read_file |
| multi-turn | 21 | 1 | 1 | ok | tool-calls | 12,255 | 7 | 11,037 | 1,211 | 958 | 9,997,000 | 2,000,000 | 7.2s | edit_file, edit_file, edit_file, edit_file |
| multi-turn | 22 | 1 | 1 | ok | tool-calls | 13,346 | 7 | 12,248 | 1,091 | 1,369 | 9,997,000 | 2,000,000 | 10.1s | edit_file, edit_file, edit_file, edit_file |
| multi-turn | 23 | 1 | 1 | ok | tool-calls | 14,848 | 7 | 13,339 | 1,502 | 113 | 9,996,000 | 2,000,000 | 2.0s | bash |
| multi-turn | 24 | 1 | 1 | ok | tool-calls | 15,916 | 5 | 14,841 | 1,070 | 77 | 9,996,000 | 2,000,000 | 1.3s | read_file |
| multi-turn | 25 | 1 | 1 | ok | tool-calls | 17,477 | 5 | 15,911 | 1,561 | 583 | 9,996,000 | 2,000,000 | 5.4s | write_file |
| multi-turn | 26 | 1 | 1 | ok | tool-calls | 18,080 | 5 | 17,472 | 603 | 116 | 9,996,000 | 2,000,000 | 2.0s | bash |
| multi-turn | 27 | 1 | 1 | ok | tool-calls | 18,894 | 5 | 18,075 | 814 | 82 | 9,996,000 | 2,000,000 | 1.3s | read_file |
| multi-turn | 28 | 1 | 1 | ok | tool-calls | 19,592 | 5 | 18,889 | 698 | 794 | 9,996,000 | 2,000,000 | 6.2s | write_file |
| multi-turn | 29 | 1 | 1 | ok | tool-calls | 20,406 | 5 | 19,587 | 814 | 110 | 9,996,000 | 2,000,000 | 1.9s | bash |
| multi-turn | 30 | 1 | 1 | ok | tool-calls | 20,622 | 5 | 20,401 | 216 | 112 | 9,996,000 | 2,000,000 | 1.5s | read_file, read_file |
| multi-turn | 31 | 1 | 1 | ok | stop | 22,141 | 7 | 20,617 | 1,517 | 346 | 9,996,000 | 2,000,000 | 4.2s |  |
| rename-across-files | 1 | 1 | 1 | ok | tool-calls | 3,129 | 3,129 | 0 | 0 | 339 | 9,998,000 | 2,000,000 | 2.9s | read_file, read_file, read_file, read_file, read_file, read_file, read_file |
| rename-across-files | 2 | 1 | 1 | ok | tool-calls | 4,472 | 7 | 0 | 4,465 | 1,305 | 9,998,000 | 2,000,000 | 9.3s | edit_file, edit_file, edit_file, edit_file, edit_file, edit_file |
| rename-across-files | 3 | 1 | 1 | ok | tool-calls | 5,970 | 7 | 4,465 | 1,498 | 115 | 9,998,000 | 2,000,000 | 2.0s | bash |
| rename-across-files | 4 | 1 | 1 | ok | tool-calls | 6,178 | 5 | 5,963 | 210 | 155 | 9,998,000 | 2,000,000 | 1.7s | read_file, read_file, read_file |
| rename-across-files | 5 | 1 | 1 | ok | stop | 6,731 | 7 | 6,173 | 551 | 219 | 9,998,000 | 2,000,000 | 2.5s |  |
| shapes-perimeter | 1 | 1 | 1 | ok | tool-calls | 3,177 | 3,177 | 0 | 0 | 181 | 9,998,000 | 2,000,000 | 1.9s | list_directory, list_directory, read_file, read_file |
| shapes-perimeter | 2 | 1 | 1 | ok | tool-calls | 3,642 | 3,642 | 0 | 0 | 64 | 9,998,000 | 2,000,000 | 1.1s | list_directory |
| shapes-perimeter | 3 | 1 | 1 | ok | tool-calls | 3,825 | 3,825 | 0 | 0 | 371 | 9,998,000 | 2,000,000 | 3.1s | read_file, read_file, read_file, read_file, read_file, read_file, read_file, read_file |
| shapes-perimeter | 4 | 1 | 1 | ok | tool-calls | 5,010 | 7 | 0 | 5,003 | 1,161 | 9,998,000 | 2,000,000 | 8.7s | edit_file, edit_file, edit_file, edit_file, edit_file, edit_file |
| shapes-perimeter | 5 | 1 | 1 | ok | tool-calls | 6,364 | 7 | 5,003 | 1,354 | 276 | 9,998,000 | 2,000,000 | 2.9s | write_file |
| shapes-perimeter | 6 | 1 | 1 | ok | tool-calls | 6,659 | 5 | 6,357 | 297 | 115 | 9,998,000 | 2,000,000 | 2.1s | bash |
| shapes-perimeter | 7 | 1 | 1 | ok | tool-calls | 6,867 | 5 | 6,654 | 208 | 142 | 9,998,000 | 2,000,000 | 1.8s | edit_file |
| shapes-perimeter | 8 | 1 | 1 | ok | tool-calls | 7,026 | 5 | 6,862 | 159 | 161 | 9,998,000 | 2,000,000 | 1.9s | bash, read_file |
| shapes-perimeter | 9 | 1 | 1 | ok | stop | 7,377 | 7 | 7,021 | 349 | 270 | 9,998,000 | 2,000,000 | 3.1s |  |
| whitespace-edit | 1 | 1 | 1 | ok | tool-calls | 3,208 | 3,208 | 0 | 0 | 155 | 9,998,000 | 2,000,000 | 1.4s | read_file, read_file, read_file |
| whitespace-edit | 2 | 1 | 1 | ok | tool-calls | 4,033 | 4,033 | 0 | 0 | 706 | 9,998,000 | 2,000,000 | 4.3s | edit_file ✗, edit_file ✗, edit_file ✗ |
| whitespace-edit | 3 | 1 | 1 | ok | tool-calls | 4,863 | 7 | 0 | 4,856 | 120 | 9,998,000 | 2,000,000 | 1.5s | bash |
| whitespace-edit | 4 | 1 | 1 | ok | tool-calls | 5,516 | 5 | 4,856 | 655 | 147 | 9,998,000 | 2,000,000 | 1.7s | bash |
| whitespace-edit | 5 | 1 | 1 | ok | tool-calls | 7,509 | 5 | 5,511 | 1,993 | 158 | 9,998,000 | 2,000,000 | 2.1s | bash |
| whitespace-edit | 6 | 1 | 1 | ok | tool-calls | 7,701 | 5 | 7,504 | 192 | 145 | 9,998,000 | 2,000,000 | 2.1s | bash |
| whitespace-edit | 7 | 1 | 1 | ok | tool-calls | 7,890 | 5 | 7,696 | 189 | 461 | 9,998,000 | 2,000,000 | 3.8s | bash |
| whitespace-edit | 8 | 1 | 1 | ok | tool-calls | 8,390 | 5 | 7,885 | 500 | 70 | 9,998,000 | 2,000,000 | 1.0s | bash |
| whitespace-edit | 9 | 1 | 1 | ok | tool-calls | 8,517 | 5 | 8,385 | 127 | 72 | 9,998,000 | 2,000,000 | 1.0s | bash |
| whitespace-edit | 10 | 1 | 1 | ok | tool-calls | 10,462 | 5 | 8,512 | 1,945 | 198 | 9,998,000 | 2,000,000 | 2.8s | bash |
| whitespace-edit | 11 | 1 | 1 | ok | tool-calls | 10,753 | 5 | 10,457 | 291 | 77 | 9,998,000 | 2,000,000 | 1.1s | read_file |
| whitespace-edit | 12 | 1 | 1 | ok | tool-calls | 11,281 | 5 | 10,748 | 528 | 132 | 9,998,000 | 2,000,000 | 1.4s | bash |
| whitespace-edit | 13 | 1 | 1 | ok | tool-calls | 11,934 | 5 | 11,276 | 653 | 151 | 9,998,000 | 2,000,000 | 1.5s | bash |
| whitespace-edit | 14 | 1 | 1 | ok | tool-calls | 12,178 | 5 | 11,929 | 244 | 216 | 9,998,000 | 2,000,000 | 1.9s | bash |
| whitespace-edit | 15 | 1 | 1 | ok | stop | 12,475 | 5 | 12,173 | 297 | 236 | 9,998,000 | 2,000,000 | 2.6s |  |

</details>

## 2026-12-12 · `3bdd397`

Command: `bun run eval --model claude-sonnet-4-6`

| Model | Max output | Passed | Input tokens | Uncached input | Output tokens | Cost (USD) | Wall time | 429s | `length` stops |
| ----- | ---------- | ------ | ------------ | -------------- | ------------- | ---------- | --------- | ---- | -------------- |
| claude-sonnet-4-6 | 128,000 | 8/8 (100%) | 537,466 | 89 | 40,946 | $1.12 | 9m 57s | 0 | 0 |

<details><summary>claude-sonnet-4-6, max output 128,000: tasks and per-request data</summary>

| Task | Passed | Requests (model calls) | Tool calls (failed) | Compactions (failed) | 429s | Wall time | Error |
| ---- | ------ | ---------------------- | ------------------- | -------------------- | ---- | --------- | ----- |
| config-question | yes | 3 (3) | 6 (0) | 0 (0) | 0 | 10.1s |  |
| fix-failing-test | yes | 4 (4) | 4 (0) | 0 (0) | 0 | 17.9s |  |
| long-file | yes | 8 (8) | 9 (0) | 0 (0) | 0 | 41.2s |  |
| move-module | yes | 21 (21) | 107 (3) | 2 (0) | 0 | 3m 53s |  |
| multi-turn | yes | 13 (13) | 15 (0) | 0 (0) | 0 | 1m 2s |  |
| rename-across-files | yes | 5 (5) | 16 (1) | 0 (0) | 0 | 27.6s |  |
| shapes-perimeter | yes | 7 (7) | 20 (0) | 0 (0) | 0 | 47.0s |  |
| whitespace-edit | yes | 8 (8) | 10 (1) | 0 (0) | 0 | 2m 38s |  |

| Task | Request | Step | Attempt | Outcome | Finish | Input | Uncached input | Cache read | Cache write | Output | Input remaining | Output remaining | Time | Tool calls (✗ failed) |
| ---- | ------- | ---- | ------- | ------- | ------ | ----- | -------------- | ---------- | ----------- | ------ | --------------- | ---------------- | ---- | --------------------- |
| config-question | 1 | 1 | 1 | ok | tool-calls | 2,180 | 3 | 0 | 2,177 | 183 | 9,999,000 | 2,000,000 | 3.0s | read_file, read_file, list_directory |
| config-question | 2 | 1 | 1 | ok | tool-calls | 2,652 | 1 | 2,177 | 474 | 143 | 9,999,000 | 2,000,000 | 2.0s | read_file, read_file, read_file |
| config-question | 3 | 1 | 1 | ok | stop | 3,235 | 1 | 2,651 | 583 | 232 | 9,999,000 | 2,000,000 | 4.9s |  |
| fix-failing-test | 1 | 1 | 1 | ok | tool-calls | 3,085 | 3 | 0 | 3,082 | 131 | 9,999,000 | 2,000,000 | 2.0s | read_file, read_file |
| fix-failing-test | 2 | 1 | 1 | ok | tool-calls | 3,541 | 1 | 3,082 | 458 | 648 | 9,998,000 | 2,000,000 | 8.9s | edit_file |
| fix-failing-test | 3 | 1 | 1 | ok | tool-calls | 4,206 | 1 | 3,540 | 665 | 102 | 9,998,000 | 2,000,000 | 3.1s | bash |
| fix-failing-test | 4 | 1 | 1 | ok | stop | 4,401 | 1 | 4,205 | 195 | 195 | 9,998,000 | 2,000,000 | 3.8s |  |
| long-file | 1 | 1 | 1 | ok | tool-calls | 3,129 | 3 | 2,097 | 1,029 | 179 | 9,998,000 | 2,000,000 | 2.5s | read_file, read_file, read_file |
| long-file | 2 | 1 | 1 | ok | tool-calls | 3,571 | 1 | 3,126 | 444 | 98 | 9,998,000 | 2,000,000 | 1.7s | glob |
| long-file | 3 | 1 | 1 | ok | tool-calls | 3,690 | 1 | 3,570 | 119 | 55 | 9,998,000 | 2,000,000 | 0.9s | glob |
| long-file | 4 | 1 | 1 | ok | tool-calls | 3,766 | 1 | 3,689 | 76 | 1,916 | 9,998,000 | 2,000,000 | 17.5s | write_file |
| long-file | 5 | 1 | 1 | ok | tool-calls | 5,702 | 1 | 3,765 | 1,936 | 103 | 9,998,000 | 2,000,000 | 2.9s | bash |
| long-file | 6 | 1 | 1 | ok | tool-calls | 5,945 | 1 | 5,701 | 243 | 229 | 9,998,000 | 2,000,000 | 4.1s | bash |
| long-file | 7 | 1 | 1 | ok | tool-calls | 6,208 | 1 | 5,944 | 263 | 308 | 9,997,000 | 2,000,000 | 4.8s | bash |
| long-file | 8 | 1 | 1 | ok | stop | 6,583 | 1 | 6,207 | 375 | 268 | 9,997,000 | 2,000,000 | 6.2s |  |
| move-module | 1 | 1 | 1 | ok | tool-calls | 3,261 | 3 | 2,097 | 1,161 | 169 | 9,998,000 | 2,000,000 | 2.8s | list_directory, list_directory |
| move-module | 2 | 1 | 1 | ok | tool-calls | 3,549 | 1 | 3,258 | 290 | 169 | 9,998,000 | 2,000,000 | 1.9s | list_directory, list_directory, list_directory, list_directory |
| move-module | 3 | 1 | 1 | ok | tool-calls | 4,169 | 1 | 3,548 | 620 | 185 | 9,998,000 | 2,000,000 | 2.4s | read_file, read_file, read_file, read_file |
| move-module | 4 | 1 | 1 | ok | tool-calls | 5,208 | 1 | 4,168 | 1,039 | 226 | 9,998,000 | 2,000,000 | 3.5s | grep ✗, grep ✗ |
| move-module | 5 | 1 | 1 | ok | tool-calls | 5,517 | 1 | 5,207 | 309 | 211 | 9,998,000 | 2,000,000 | 3.4s | bash, bash |
| move-module | 6 | 1 | 1 | ok | tool-calls | 11,725 | 1 | 5,516 | 6,208 | 1,546 | 9,998,000 | 2,000,000 | 18.1s | read_file, read_file, read_file, read_file, read_file, read_file, read_file, read_file, read_file, read_file, read_file, read_file |
| move-module | 7 | 1 | 1 | ok | tool-calls | 16,118 | 1 | 11,724 | 4,393 | 577 | 9,998,000 | 2,000,000 | 5.8s | read_file, read_file, read_file, read_file, read_file, read_file, read_file, read_file, read_file, read_file, read_file, read_file |
| move-module | 8 | 1 | 1 | ok | tool-calls | 19,403 | 1 | 16,117 | 3,285 | 203 | 9,998,000 | 2,000,000 | 3.1s | read_file, read_file, read_file |
| move-module | 9 | 1 | 1 | ok | tool-calls | 19,997 | 1 | 19,402 | 594 | 4,375 | 9,998,000 | 2,000,000 | 56.1s | write_file |
| move-module | 10 | 1 | 1 | ok | tool-calls | 8,825 | 1 | 2,745 | 6,079 | 155 | 9,996,000 | 2,000,000 | 2.2s | read_file, read_file, read_file |
| move-module | 11 | 1 | 1 | ok | tool-calls | 9,423 | 1 | 8,824 | 598 | 70 | 9,996,000 | 2,000,000 | 1.5s | glob |
| move-module | 12 | 1 | 1 | ok | tool-calls | 9,810 | 1 | 9,422 | 387 | 1,129 | 9,996,000 | 2,000,000 | 9.1s | read_file, read_file, read_file, read_file, read_file, read_file, read_file, read_file, read_file, read_file, read_file, read_file, read_file, read_file, read_file, read_file, read_file, read_file, read_file, read_file, read_file, read_file, read_file, read_file |
| move-module | 13 | 1 | 1 | ok | tool-calls | 16,481 | 1 | 9,809 | 6,671 | 831 | 9,995,000 | 2,000,000 | 14.9s | write_file, write_file, write_file |
| move-module | 14 | 1 | 1 | ok | tool-calls | 17,421 | 1 | 16,480 | 940 | 5,805 | 9,995,000 | 2,000,000 | 49.3s | write_file, write_file, write_file, write_file, write_file, write_file, write_file, write_file, write_file, write_file, write_file, write_file, write_file, write_file, write_file, write_file, write_file, write_file, write_file, write_file, write_file, write_file, write_file, write_file |
| move-module | 15 | 1 | 1 | ok | tool-calls | 11,609 | 1 | 2,745 | 8,863 | 214 | 9,995,000 | 2,000,000 | 3.3s | read_file, read_file, read_file, read_file |
| move-module | 16 | 1 | 1 | ok | tool-calls | 12,622 | 1 | 11,608 | 1,013 | 114 | 9,995,000 | 2,000,000 | 1.9s | delete_file, delete_file |
| move-module | 17 | 1 | 1 | ok | tool-calls | 12,807 | 1 | 12,621 | 185 | 109 | 9,995,000 | 2,000,000 | 2.8s | bash |
| move-module | 18 | 1 | 1 | ok | tool-calls | 13,009 | 1 | 12,806 | 202 | 88 | 9,995,000 | 2,000,000 | 2.1s | grep ✗ |
| move-module | 19 | 1 | 1 | ok | tool-calls | 13,129 | 1 | 13,008 | 120 | 125 | 9,995,000 | 2,000,000 | 1.7s | bash |
| move-module | 20 | 1 | 1 | ok | tool-calls | 13,334 | 1 | 13,128 | 205 | 171 | 9,995,000 | 2,000,000 | 3.3s | read_file |
| move-module | 21 | 1 | 1 | ok | stop | 13,633 | 1 | 13,333 | 299 | 477 | 9,995,000 | 2,000,000 | 10.8s |  |
| multi-turn | 1 | 1 | 1 | ok | tool-calls | 3,110 | 3 | 2,097 | 1,010 | 175 | 9,999,000 | 2,000,000 | 2.7s | read_file, read_file, read_file |
| multi-turn | 2 | 1 | 1 | ok | tool-calls | 3,890 | 1 | 3,107 | 782 | 720 | 9,998,000 | 2,000,000 | 7.2s | write_file, write_file |
| multi-turn | 3 | 1 | 1 | ok | tool-calls | 4,687 | 1 | 3,889 | 797 | 104 | 9,998,000 | 2,000,000 | 2.6s | bash |
| multi-turn | 4 | 1 | 1 | ok | stop | 4,884 | 1 | 4,686 | 197 | 214 | 9,998,000 | 2,000,000 | 5.1s |  |
| multi-turn | 5 | 1 | 1 | ok | tool-calls | 5,135 | 3 | 4,883 | 249 | 93 | 9,998,000 | 2,000,000 | 1.8s | read_file |
| multi-turn | 6 | 1 | 1 | ok | tool-calls | 5,579 | 1 | 5,132 | 446 | 248 | 9,998,000 | 2,000,000 | 3.1s | edit_file |
| multi-turn | 7 | 1 | 1 | ok | tool-calls | 5,844 | 1 | 5,578 | 265 | 569 | 9,998,000 | 2,000,000 | 6.7s | edit_file |
| multi-turn | 8 | 1 | 1 | ok | tool-calls | 6,430 | 1 | 5,843 | 586 | 104 | 9,998,000 | 2,000,000 | 2.6s | bash |
| multi-turn | 9 | 1 | 1 | ok | stop | 6,627 | 1 | 6,429 | 197 | 210 | 9,998,000 | 2,000,000 | 5.1s |  |
| multi-turn | 10 | 1 | 1 | ok | tool-calls | 6,900 | 3 | 6,626 | 271 | 127 | 9,998,000 | 2,000,000 | 1.9s | read_file, read_file |
| multi-turn | 11 | 1 | 1 | ok | tool-calls | 8,150 | 1 | 6,897 | 1,252 | 1,411 | 9,998,000 | 2,000,000 | 13.8s | write_file, write_file |
| multi-turn | 12 | 1 | 1 | ok | tool-calls | 9,640 | 1 | 8,149 | 1,490 | 104 | 9,997,000 | 2,000,000 | 2.7s | bash |
| multi-turn | 13 | 1 | 1 | ok | stop | 9,837 | 1 | 9,639 | 197 | 262 | 9,997,000 | 2,000,000 | 6.6s |  |
| rename-across-files | 1 | 1 | 1 | ok | tool-calls | 3,129 | 3 | 2,097 | 1,029 | 354 | 9,998,000 | 2,000,000 | 4.5s | read_file, read_file, read_file, read_file, read_file, read_file, read_file |
| rename-across-files | 2 | 1 | 1 | ok | tool-calls | 4,487 | 1 | 3,126 | 1,360 | 1,350 | 9,998,000 | 2,000,000 | 14.4s | edit_file, edit_file, edit_file, edit_file, edit_file, edit_file |
| rename-across-files | 3 | 1 | 1 | ok | tool-calls | 6,030 | 1 | 4,486 | 1,543 | 121 | 9,998,000 | 2,000,000 | 2.7s | grep ✗, bash |
| rename-across-files | 4 | 1 | 1 | ok | tool-calls | 6,303 | 1 | 6,029 | 273 | 74 | 9,998,000 | 2,000,000 | 1.5s | bash |
| rename-across-files | 5 | 1 | 1 | ok | stop | 6,411 | 1 | 6,302 | 108 | 178 | 9,998,000 | 2,000,000 | 4.3s |  |
| shapes-perimeter | 1 | 1 | 1 | ok | tool-calls | 3,176 | 3 | 2,097 | 1,076 | 260 | 9,998,000 | 2,000,000 | 3.7s | list_directory, read_file, read_file, read_file, read_file |
| shapes-perimeter | 2 | 1 | 1 | ok | tool-calls | 4,113 | 1 | 3,173 | 939 | 276 | 9,998,000 | 2,000,000 | 2.8s | read_file, read_file, read_file, read_file, read_file, read_file |
| shapes-perimeter | 3 | 1 | 1 | ok | tool-calls | 4,831 | 1 | 4,112 | 718 | 2,115 | 9,998,000 | 2,000,000 | 26.0s | edit_file, edit_file, edit_file, edit_file, edit_file, edit_file |
| shapes-perimeter | 4 | 1 | 1 | ok | tool-calls | 7,139 | 1 | 4,830 | 2,308 | 293 | 9,998,000 | 2,000,000 | 4.4s | write_file |
| shapes-perimeter | 5 | 1 | 1 | ok | tool-calls | 7,451 | 1 | 7,138 | 312 | 104 | 9,997,000 | 2,000,000 | 2.5s | bash |
| shapes-perimeter | 6 | 1 | 1 | ok | tool-calls | 7,648 | 1 | 7,450 | 197 | 149 | 9,997,000 | 2,000,000 | 2.4s | edit_file |
| shapes-perimeter | 7 | 1 | 1 | ok | stop | 7,814 | 1 | 7,647 | 166 | 310 | 9,997,000 | 2,000,000 | 4.9s |  |
| whitespace-edit | 1 | 1 | 1 | ok | tool-calls | 3,209 | 3 | 2,097 | 1,109 | 140 | 9,998,000 | 2,000,000 | 2.7s | read_file, read_file |
| whitespace-edit | 2 | 1 | 1 | ok | tool-calls | 3,919 | 1 | 3,206 | 712 | 4,076 | 9,998,000 | 2,000,000 | 1m 0s | bash, bash |
| whitespace-edit | 3 | 1 | 1 | ok | tool-calls | 8,180 | 1 | 3,918 | 4,261 | 112 | 9,997,000 | 2,000,000 | 2.2s | bash |
| whitespace-edit | 4 | 1 | 1 | ok | tool-calls | 10,282 | 1 | 8,179 | 2,102 | 2,018 | 9,997,000 | 2,000,000 | 36.1s | edit_file ✗ |
| whitespace-edit | 5 | 1 | 1 | ok | tool-calls | 12,332 | 1 | 10,281 | 2,050 | 1,131 | 9,996,000 | 2,000,000 | 19.1s | bash |
| whitespace-edit | 6 | 1 | 1 | ok | tool-calls | 13,505 | 1 | 12,331 | 1,173 | 270 | 9,995,000 | 2,000,000 | 5.7s | bash, bash |
| whitespace-edit | 7 | 1 | 1 | ok | tool-calls | 16,142 | 1 | 13,504 | 2,637 | 1,106 | 9,995,000 | 2,000,000 | 22.7s | bash |
| whitespace-edit | 8 | 1 | 1 | ok | stop | 17,708 | 1 | 16,141 | 1,566 | 429 | 9,995,000 | 2,000,000 | 9.2s |  |

</details>

## 2026-12-12 · `0c75838-dirty`

Command: `bun run eval`

| Model | Max output | Passed | Input tokens | Uncached input | Output tokens | Cost (USD) | Wall time | 429s | `length` stops |
| ----- | ---------- | ------ | ------------ | -------------- | ------------- | ---------- | --------- | ---- | -------------- |
| claude-haiku-5-5 | 128,000 | 8/8 (100%) | 398,522 | 122 | 30,177 | $0.03 | 2m 43s | 0 | 0 |

<details><summary>claude-haiku-5-5, max output 128,000: tasks and per-request data</summary>

| Task | Passed | Requests (model calls) | Tool calls (failed) | Compactions (failed) | 429s | Wall time | Error |
| ---- | ------ | ---------------------- | ------------------- | -------------------- | ---- | --------- | ----- |
| config-question | yes | 3 (3) | 7 (1) | 0 (0) | 0 | 5.0s |  |
| fix-failing-test | yes | 4 (4) | 5 (1) | 0 (0) | 0 | 6.7s |  |
| long-file | yes | 4 (4) | 4 (0) | 0 (0) | 0 | 14.6s |  |
| move-module | yes | 15 (15) | 17 (1) | 2 (0) | 0 | 1m 17s |  |
| multi-turn | yes | 12 (12) | 20 (1) | 0 (0) | 0 | 30.5s |  |
| rename-across-files | yes | 7 (7) | 7 (1) | 0 (0) | 0 | 12.6s |  |
| shapes-perimeter | yes | 3 (3) | 10 (0) | 0 (0) | 0 | 9.3s |  |
| whitespace-edit | yes | 3 (3) | 4 (0) | 0 (0) | 0 | 7.8s |  |

| Task | Request | Step | Attempt | Outcome | Finish | Input | Uncached input | Cache read | Cache write | Output | Input remaining | Output remaining | Time | Tool calls (✗ failed) |
| ---- | ------- | ---- | ------- | ------- | ------ | ----- | -------------- | ---------- | ----------- | ------ | --------------- | ---------------- | ---- | --------------------- |
| config-question | 1 | 1 | 1 | ok | tool-calls | 2,569 | 4 | 0 | 2,565 | 176 | 9,999,000 | 2,000,000 | 1.3s | grep ✗, glob |
| config-question | 2 | 1 | 1 | ok | tool-calls | 2,885 | 2 | 2,565 | 318 | 256 | 9,999,000 | 2,000,000 | 1.8s | read_file, read_file, read_file, read_file, read_file |
| config-question | 3 | 1 | 1 | ok | stop | 3,939 | 2 | 2,883 | 1,054 | 321 | 9,999,000 | 2,000,000 | 1.8s |  |
| fix-failing-test | 1 | 1 | 1 | ok | tool-calls | 3,785 | 4 | 2,844 | 937 | 88 | 9,998,000 | 2,000,000 | 0.9s | bash |
| fix-failing-test | 2 | 1 | 1 | ok | tool-calls | 4,928 | 2 | 3,781 | 1,145 | 512 | 9,998,000 | 2,000,000 | 2.5s | edit_file ✗, bash |
| fix-failing-test | 3 | 1 | 1 | ok | tool-calls | 5,676 | 2 | 4,926 | 748 | 303 | 9,998,000 | 2,000,000 | 1.5s | edit_file, bash |
| fix-failing-test | 4 | 1 | 1 | ok | stop | 6,146 | 2 | 5,674 | 470 | 225 | 9,998,000 | 2,000,000 | 1.7s |  |
| long-file | 1 | 1 | 1 | ok | tool-calls | 3,842 | 4 | 2,844 | 994 | 113 | 9,998,000 | 2,000,000 | 1.5s | read_file |
| long-file | 2 | 1 | 1 | ok | tool-calls | 4,047 | 2 | 3,838 | 207 | 2,818 | 9,998,000 | 2,000,000 | 9.0s | write_file, bash |
| long-file | 3 | 1 | 1 | ok | tool-calls | 7,101 | 2 | 4,045 | 3,054 | 350 | 9,997,000 | 2,000,000 | 2.2s | bash |
| long-file | 4 | 1 | 1 | ok | stop | 7,526 | 2 | 7,099 | 425 | 264 | 9,997,000 | 2,000,000 | 1.8s |  |
| move-module | 1 | 1 | 1 | ok | tool-calls | 4,008 | 4 | 2,844 | 1,160 | 208 | 9,998,000 | 2,000,000 | 1.3s | bash |
| move-module | 2 | 1 | 1 | ok | tool-calls | 7,268 | 2 | 4,004 | 3,262 | 459 | 9,998,000 | 2,000,000 | 2.9s | bash |
| move-module | 3 | 1 | 1 | ok | tool-calls | 15,263 | 2 | 7,266 | 7,995 | 625 | 9,998,000 | 2,000,000 | 3.0s | bash |
| move-module | 4 | 1 | 1 | ok | tool-calls | 16,722 | 2 | 15,261 | 1,459 | 4,515 | 9,997,000 | 2,000,000 | 16.6s | write_file, write_file, write_file, bash |
| move-module | 5 | 1 | 1 | ok | tool-calls | 7,064 | 2 | 3,685 | 3,377 | 422 | 9,997,000 | 2,000,000 | 2.9s | bash |
| move-module | 6 | 1 | 1 | ok | tool-calls | 8,440 | 2 | 7,062 | 1,376 | 218 | 9,997,000 | 2,000,000 | 1.6s | grep ✗ |
| move-module | 7 | 1 | 1 | ok | tool-calls | 8,684 | 2 | 8,438 | 244 | 94 | 9,996,000 | 2,000,000 | 0.9s | bash |
| move-module | 8 | 1 | 1 | ok | tool-calls | 10,788 | 2 | 8,682 | 2,104 | 521 | 9,996,000 | 2,000,000 | 3.2s | bash |
| move-module | 9 | 1 | 1 | ok | tool-calls | 12,741 | 2 | 10,786 | 1,953 | 3,208 | 9,996,000 | 2,000,000 | 12.0s | bash |
| move-module | 10 | 1 | 1 | ok | tool-calls | 16,264 | 2 | 12,739 | 3,523 | 491 | 9,995,000 | 2,000,000 | 2.6s | bash |
| move-module | 11 | 1 | 1 | ok | tool-calls | 17,571 | 2 | 16,262 | 1,307 | 325 | 9,994,000 | 2,000,000 | 2.1s | bash |
| move-module | 12 | 1 | 1 | ok | tool-calls | 19,574 | 2 | 17,569 | 2,003 | 550 | 9,994,000 | 2,000,000 | 3.7s | bash |
| move-module | 13 | 1 | 1 | ok | tool-calls | 8,502 | 2 | 3,685 | 4,815 | 238 | 9,997,000 | 2,000,000 | 2.0s | bash |
| move-module | 14 | 1 | 1 | ok | tool-calls | 10,291 | 2 | 8,500 | 1,789 | 362 | 9,997,000 | 2,000,000 | 2.8s | bash |
| move-module | 15 | 1 | 1 | ok | stop | 11,156 | 2 | 10,289 | 865 | 588 | 9,997,000 | 2,000,000 | 3.3s |  |
| multi-turn | 1 | 1 | 1 | ok | tool-calls | 3,815 | 4 | 2,844 | 967 | 151 | 9,998,000 | 2,000,000 | 1.0s | read_file, read_file, read_file |
| multi-turn | 2 | 1 | 1 | ok | tool-calls | 4,724 | 2 | 3,811 | 911 | 750 | 9,998,000 | 2,000,000 | 2.7s | edit_file, edit_file, edit_file |
| multi-turn | 3 | 1 | 1 | ok | tool-calls | 5,582 | 2 | 4,722 | 858 | 122 | 9,998,000 | 2,000,000 | 1.0s | bash |
| multi-turn | 4 | 1 | 1 | ok | tool-calls | 6,456 | 2 | 5,580 | 874 | 203 | 9,998,000 | 2,000,000 | 1.4s | bash |
| multi-turn | 5 | 1 | 1 | ok | tool-calls | 6,904 | 2 | 6,454 | 448 | 525 | 9,998,000 | 2,000,000 | 2.9s | bash |
| multi-turn | 6 | 1 | 1 | ok | tool-calls | 7,636 | 2 | 6,902 | 732 | 806 | 9,998,000 | 2,000,000 | 3.1s | write_file, bash |
| multi-turn | 7 | 1 | 1 | ok | stop | 8,733 | 2 | 7,634 | 1,097 | 252 | 9,997,000 | 2,000,000 | 1.7s |  |
| multi-turn | 8 | 1 | 1 | ok | tool-calls | 9,032 | 4 | 8,731 | 297 | 957 | 9,997,000 | 2,000,000 | 3.5s | edit_file, edit_file, bash |
| multi-turn | 9 | 1 | 1 | ok | stop | 10,198 | 2 | 9,028 | 1,168 | 181 | 9,997,000 | 2,000,000 | 1.3s |  |
| multi-turn | 10 | 1 | 1 | ok | tool-calls | 10,461 | 4 | 10,196 | 261 | 342 | 9,996,000 | 2,000,000 | 2.0s | grep ✗, read_file, read_file |
| multi-turn | 11 | 1 | 1 | ok | tool-calls | 12,208 | 2 | 10,457 | 1,749 | 2,009 | 9,996,000 | 2,000,000 | 6.7s | write_file, write_file, bash |
| multi-turn | 12 | 1 | 1 | ok | stop | 14,432 | 2 | 12,206 | 2,224 | 198 | 9,996,000 | 2,000,000 | 2.3s |  |
| rename-across-files | 1 | 1 | 1 | ok | tool-calls | 3,844 | 4 | 2,844 | 996 | 96 | 9,998,000 | 2,000,000 | 1.0s | grep ✗, git_status |
| rename-across-files | 2 | 1 | 1 | ok | tool-calls | 4,051 | 2 | 3,840 | 209 | 80 | 9,998,000 | 2,000,000 | 1.4s | bash |
| rename-across-files | 3 | 1 | 1 | ok | tool-calls | 4,584 | 2 | 4,049 | 533 | 323 | 9,998,000 | 2,000,000 | 2.3s | bash |
| rename-across-files | 4 | 1 | 1 | ok | tool-calls | 5,435 | 2 | 4,582 | 851 | 400 | 9,998,000 | 2,000,000 | 2.9s | bash |
| rename-across-files | 5 | 1 | 1 | ok | tool-calls | 6,345 | 2 | 5,433 | 910 | 344 | 9,998,000 | 2,000,000 | 1.9s | bash |
| rename-across-files | 6 | 1 | 1 | ok | tool-calls | 6,874 | 2 | 6,343 | 529 | 27 | 9,998,000 | 2,000,000 | 1.4s | git_diff |
| rename-across-files | 7 | 1 | 1 | ok | stop | 8,504 | 2 | 6,872 | 1,630 | 243 | 9,998,000 | 2,000,000 | 1.6s |  |
| shapes-perimeter | 1 | 1 | 1 | ok | tool-calls | 3,911 | 4 | 2,844 | 1,063 | 173 | 9,998,000 | 2,000,000 | 1.1s | bash |
| shapes-perimeter | 2 | 1 | 1 | ok | tool-calls | 5,042 | 2 | 3,907 | 1,133 | 1,859 | 9,998,000 | 2,000,000 | 6.3s | write_file, write_file, write_file, write_file, write_file, write_file, write_file, edit_file, bash |
| shapes-perimeter | 3 | 1 | 1 | ok | stop | 7,320 | 2 | 5,040 | 2,278 | 318 | 9,997,000 | 2,000,000 | 1.8s |  |
| whitespace-edit | 1 | 1 | 1 | ok | tool-calls | 3,933 | 4 | 2,844 | 1,085 | 171 | 9,998,000 | 2,000,000 | 1.1s | read_file, read_file, bash |
| whitespace-edit | 2 | 1 | 1 | ok | tool-calls | 4,973 | 2 | 3,929 | 1,042 | 1,033 | 9,998,000 | 2,000,000 | 4.4s | bash |
| whitespace-edit | 3 | 1 | 1 | ok | stop | 6,745 | 2 | 4,971 | 1,772 | 364 | 9,998,000 | 2,000,000 | 2.2s |  |

</details>

## 2026-12-12 · `886e49d`

Command: `bun run eval --model gpt-6.2-sol`

| Model | Max output | Passed | Input tokens | Uncached input | Output tokens | Cost (USD) | Wall time | 429s | `length` stops |
| ----- | ---------- | ------ | ------------ | -------------- | ------------- | ---------- | --------- | ---- | -------------- |
| gpt-6.2-sol | 128,000 | 8/8 (100%) | 197,447 | 147 | 10,067 | $0.23 | 3m 28s | 0 | 0 |

<details><summary>gpt-6.2-sol, max output 128,000: tasks and per-request data</summary>

| Task | Passed | Requests (model calls) | Tool calls (failed) | Compactions (failed) | 429s | Wall time | Error |
| ---- | ------ | ---------------------- | ------------------- | -------------------- | ---- | --------- | ----- |
| config-question | yes | 3 (3) | 7 (0) | 0 (0) | 0 | 11.1s |  |
| fix-failing-test | yes | 4 (4) | 7 (0) | 0 (0) | 0 | 9.9s |  |
| long-file | yes | 4 (4) | 6 (0) | 0 (0) | 0 | 23.0s |  |
| move-module | yes | 7 (7) | 19 (1) | 0 (0) | 0 | 43.5s |  |
| multi-turn | yes | 15 (15) | 25 (1) | 0 (0) | 0 | 1m 1s |  |
| rename-across-files | yes | 5 (5) | 14 (1) | 0 (0) | 0 | 15.3s |  |
| shapes-perimeter | yes | 7 (7) | 18 (0) | 0 (0) | 0 | 28.4s |  |
| whitespace-edit | yes | 4 (4) | 7 (0) | 0 (0) | 0 | 16.2s |  |

| Task | Request | Step | Attempt | Outcome | Finish | Input | Uncached input | Cache read | Cache write | Output | Input remaining | Output remaining | Time | Tool calls (✗ failed) |
| ---- | ------- | ---- | ------- | ------- | ------ | ----- | -------------- | ---------- | ----------- | ------ | --------------- | ---------------- | ---- | --------------------- |
| config-question | 1 | 1 | 1 | ok | tool-calls | 1,157 | 3 | 0 | 1,154 | 82 | - | - | 5.1s | read_file, read_file, read_file, glob |
| config-question | 2 | 1 | 1 | ok | tool-calls | 1,495 | 3 | 1,154 | 338 | 72 | - | - | 4.1s | read_file, read_file, read_file |
| config-question | 3 | 1 | 1 | ok | stop | 1,904 | 3 | 1,492 | 409 | 13 | - | - | 1.8s |  |
| fix-failing-test | 1 | 1 | 1 | ok | tool-calls | 1,725 | 3 | 0 | 1,722 | 83 | - | - | 2.6s | git_status, read_file, read_file, bash |
| fix-failing-test | 2 | 1 | 1 | ok | tool-calls | 2,586 | 3 | 1,722 | 861 | 119 | - | - | 2.9s | edit_file |
| fix-failing-test | 3 | 1 | 1 | ok | tool-calls | 2,722 | 3 | 2,583 | 136 | 47 | - | - | 2.2s | bash, git_diff |
| fix-failing-test | 4 | 1 | 1 | ok | stop | 3,062 | 3 | 2,719 | 340 | 48 | - | - | 2.1s |  |
| long-file | 1 | 1 | 1 | ok | tool-calls | 1,764 | 3 | 0 | 1,761 | 63 | - | - | 2.4s | read_file, git_status, glob |
| long-file | 2 | 1 | 1 | ok | tool-calls | 1,947 | 3 | 1,761 | 183 | 1,147 | - | - | 14.2s | write_file |
| long-file | 3 | 1 | 1 | ok | tool-calls | 3,112 | 3 | 1,944 | 1,165 | 185 | - | - | 3.6s | bash, bash |
| long-file | 4 | 1 | 1 | ok | stop | 3,462 | 3 | 3,109 | 350 | 83 | - | - | 2.7s |  |
| move-module | 1 | 1 | 1 | ok | tool-calls | 1,874 | 3 | 0 | 1,871 | 65 | - | - | 2.4s | git_status, grep ✗, glob |
| move-module | 2 | 1 | 1 | ok | tool-calls | 2,275 | 3 | 1,871 | 401 | 118 | - | - | 2.9s | bash, read_file, read_file, read_file, read_file |
| move-module | 3 | 1 | 1 | ok | tool-calls | 4,537 | 3 | 2,272 | 2,262 | 61 | - | - | 2.4s | bash |
| move-module | 4 | 1 | 1 | ok | tool-calls | 9,077 | 3 | 4,534 | 4,540 | 839 | - | - | 11.0s | bash, write_file, write_file, edit_file |
| move-module | 5 | 1 | 1 | ok | tool-calls | 10,219 | 3 | 9,074 | 1,142 | 709 | - | - | 10.4s | bash, delete_file, delete_file |
| move-module | 6 | 1 | 1 | ok | tool-calls | 10,988 | 3 | 10,216 | 769 | 697 | - | - | 10.3s | bash, git_diff, bash |
| move-module | 7 | 1 | 1 | ok | stop | 18,162 | 3 | 10,985 | 7,174 | 132 | - | - | 3.7s |  |
| multi-turn | 1 | 1 | 1 | ok | tool-calls | 1,744 | 3 | 0 | 1,741 | 92 | - | - | 2.6s | git_status, git_diff, read_file, read_file, read_file |
| multi-turn | 2 | 1 | 1 | ok | tool-calls | 2,363 | 3 | 1,741 | 619 | 284 | - | - | 4.8s | edit_file, edit_file |
| multi-turn | 3 | 1 | 1 | ok | tool-calls | 2,679 | 3 | 2,360 | 316 | 129 | - | - | 3.1s | edit_file |
| multi-turn | 4 | 1 | 1 | ok | tool-calls | 2,825 | 3 | 2,676 | 146 | 19 | - | - | 1.9s | bash |
| multi-turn | 5 | 1 | 1 | ok | stop | 2,926 | 3 | 2,822 | 101 | 73 | - | - | 2.5s |  |
| multi-turn | 6 | 1 | 1 | ok | tool-calls | 3,037 | 3 | 2,923 | 111 | 77 | - | - | 2.5s | git_status, git_diff, read_file, read_file |
| multi-turn | 7 | 1 | 1 | ok | tool-calls | 4,295 | 3 | 3,034 | 1,258 | 465 | - | - | 6.8s | edit_file, edit_file |
| multi-turn | 8 | 1 | 1 | ok | tool-calls | 4,792 | 3 | 4,292 | 497 | 24 | - | - | 2.0s | bash |
| multi-turn | 9 | 1 | 1 | ok | stop | 4,898 | 3 | 4,789 | 106 | 57 | - | - | 2.8s |  |
| multi-turn | 10 | 1 | 1 | ok | tool-calls | 5,018 | 3 | 4,895 | 120 | 65 | - | - | 2.4s | git_status, git_diff, grep ✗ |
| multi-turn | 11 | 1 | 1 | ok | tool-calls | 6,052 | 3 | 5,015 | 1,034 | 193 | - | - | 3.9s | edit_file, edit_file |
| multi-turn | 12 | 1 | 1 | ok | tool-calls | 6,277 | 3 | 6,049 | 225 | 966 | - | - | 13.0s | edit_file, edit_file |
| multi-turn | 13 | 1 | 1 | ok | tool-calls | 7,275 | 3 | 6,274 | 998 | 313 | - | - | 5.7s | edit_file |
| multi-turn | 14 | 1 | 1 | ok | tool-calls | 7,605 | 3 | 7,272 | 330 | 43 | - | - | 3.2s | bash |
| multi-turn | 15 | 1 | 1 | ok | stop | 7,730 | 3 | 7,602 | 125 | 91 | - | - | 3.4s |  |
| rename-across-files | 1 | 1 | 1 | ok | tool-calls | 1,760 | 3 | 0 | 1,757 | 65 | - | - | 2.6s | git_status, grep ✗, read_file |
| rename-across-files | 2 | 1 | 1 | ok | tool-calls | 1,951 | 3 | 1,757 | 191 | 59 | - | - | 2.5s | bash, git_diff |
| rename-across-files | 3 | 1 | 1 | ok | tool-calls | 2,307 | 3 | 1,948 | 356 | 322 | - | - | 5.1s | edit_file, edit_file, edit_file, edit_file, edit_file, edit_file |
| rename-across-files | 4 | 1 | 1 | ok | tool-calls | 2,721 | 3 | 2,304 | 414 | 91 | - | - | 2.7s | bash, bash, git_diff |
| rename-across-files | 5 | 1 | 1 | ok | stop | 3,925 | 3 | 2,718 | 1,204 | 61 | - | - | 2.3s |  |
| shapes-perimeter | 1 | 1 | 1 | ok | tool-calls | 1,805 | 3 | 0 | 1,802 | 95 | - | - | 2.8s | git_status, glob, read_file, read_file, read_file |
| shapes-perimeter | 2 | 1 | 1 | ok | tool-calls | 2,307 | 3 | 1,802 | 502 | 91 | - | - | 2.7s | git_diff, bash, glob |
| shapes-perimeter | 3 | 1 | 1 | ok | tool-calls | 2,833 | 3 | 2,304 | 526 | 847 | - | - | 11.1s | edit_file, edit_file, edit_file, edit_file, edit_file, edit_file, write_file |
| shapes-perimeter | 4 | 1 | 1 | ok | tool-calls | 3,787 | 3 | 2,830 | 954 | 19 | - | - | 2.8s | bash |
| shapes-perimeter | 5 | 1 | 1 | ok | tool-calls | 3,888 | 3 | 3,784 | 101 | 52 | - | - | 2.8s | edit_file |
| shapes-perimeter | 6 | 1 | 1 | ok | tool-calls | 3,957 | 3 | 3,885 | 69 | 24 | - | - | 2.7s | bash |
| shapes-perimeter | 7 | 1 | 1 | ok | stop | 4,063 | 3 | 3,954 | 106 | 85 | - | - | 3.2s |  |
| whitespace-edit | 1 | 1 | 1 | ok | tool-calls | 1,824 | 3 | 0 | 1,821 | 104 | - | - | 2.9s | git_status, git_diff, bash, read_file |
| whitespace-edit | 2 | 1 | 1 | ok | tool-calls | 2,478 | 3 | 1,821 | 654 | 309 | - | - | 5.0s | bash |
| whitespace-edit | 3 | 1 | 1 | ok | tool-calls | 2,819 | 3 | 2,475 | 341 | 311 | - | - | 5.0s | bash, bash |
| whitespace-edit | 4 | 1 | 1 | ok | stop | 3,438 | 3 | 2,816 | 619 | 78 | - | - | 2.9s |  |

</details>

## `move-module` on Haiku 5.5, real baseline · `353e873` (5 runs)

The Day 4 result for this task (Haiku 4.5, failed) was not a valid baseline: the runner ran a step's tool calls all at once, and two edits to one file tore it. These runs use the fixed runner, atomic file tools and the fixture's new typecheck script.

| Model | Runs | Passed | Cost per run (USD) | Wall time per run | Requests per run | 429s | `length` stops |
| ----- | ---- | ------ | ------------------ | ----------------- | ---------------- | ---- | -------------- |
| claude-haiku-5-5 | 5 | 5/5 | $0.01 to $0.02 | 42s to 1m 28s | 10 to 16 | 0 | 0 |

Five earlier runs the same day (`be728f0`) also passed. In two of them the file tools refused valid absolute paths, because the runner gave the work dir by a linked path; `353e873` fixes that. In one, Haiku made two edits to the same file in one step for 24 files, which is what broke Day 4's run. All of them landed.

The five raw runs follow.

## 2026-12-13 · `353e873`

Command: `bun run eval --model claude-haiku-5-5 --task move-module --no-append`

| Model | Max output | Passed | Input tokens | Uncached input | Output tokens | Cost (USD) | Wall time | 429s | `length` stops |
| ----- | ---------- | ------ | ------------ | -------------- | ------------- | ---------- | --------- | ---- | -------------- |
| claude-haiku-5-5 | 128,000 | 1/1 (100%) | 202,311 | 32 | 9,917 | $0.01 | 55.3s | 0 | 0 |

<details><summary>claude-haiku-5-5, max output 128,000: tasks and per-request data</summary>

| Task | Passed | Requests (model calls) | Tool calls (failed) | Compactions (failed) | 429s | Wall time | Error |
| ---- | ------ | ---------------------- | ------------------- | -------------------- | ---- | --------- | ----- |
| move-module | yes | 15 (15) | 15 (1) | 1 (0) | 0 | 55.3s |  |

| Task | Request | Step | Attempt | Outcome | Finish | Input | Uncached input | Cache read | Cache write | Output | Input remaining | Output remaining | Time | Tool calls (✗ failed) |
| ---- | ------- | ---- | ------- | ------- | ------ | ----- | -------------- | ---------- | ----------- | ------ | --------------- | ---------------- | ---- | --------------------- |
| move-module | 1 | 1 | 1 | ok | tool-calls | 4,018 | 4 | 2,844 | 1,170 | 215 | 9,998,000 | 2,000,000 | 1.4s | bash |
| move-module | 2 | 1 | 1 | ok | tool-calls | 7,456 | 2 | 4,014 | 3,440 | 489 | 9,998,000 | 2,000,000 | 2.4s | bash |
| move-module | 3 | 1 | 1 | ok | tool-calls | 10,425 | 2 | 7,454 | 2,969 | 210 | 9,998,000 | 2,000,000 | 1.2s | bash |
| move-module | 4 | 1 | 1 | ok | tool-calls | 12,775 | 2 | 10,423 | 2,350 | 2,035 | 9,998,000 | 2,000,000 | 8.3s | bash |
| move-module | 5 | 1 | 1 | ok | tool-calls | 15,834 | 2 | 12,773 | 3,059 | 984 | 9,997,000 | 2,000,000 | 4.3s | bash |
| move-module | 6 | 1 | 1 | ok | tool-calls | 17,122 | 2 | 15,832 | 1,288 | 214 | 9,996,000 | 2,000,000 | 1.5s | bash |
| move-module | 7 | 1 | 1 | ok | tool-calls | 17,725 | 2 | 17,120 | 603 | 594 | 9,996,000 | 2,000,000 | 2.7s | bash |
| move-module | 8 | 1 | 1 | ok | tool-calls | 18,360 | 2 | 17,723 | 635 | 451 | 9,996,000 | 2,000,000 | 2.3s | bash |
| move-module | 9 | 1 | 1 | ok | tool-calls | 19,206 | 2 | 18,358 | 846 | 1,430 | 9,996,000 | 2,000,000 | 6.2s | bash |
| move-module | 10 | 1 | 1 | ok | tool-calls | 9,354 | 2 | 3,695 | 5,657 | 431 | 9,997,000 | 2,000,000 | 2.2s | bash |
| move-module | 11 | 1 | 1 | ok | tool-calls | 11,148 | 2 | 9,352 | 1,794 | 550 | 9,996,000 | 2,000,000 | 2.7s | bash |
| move-module | 12 | 1 | 1 | ok | tool-calls | 12,774 | 2 | 11,146 | 1,626 | 623 | 9,996,000 | 2,000,000 | 2.6s | edit_file ✗, bash |
| move-module | 13 | 1 | 1 | ok | tool-calls | 14,628 | 2 | 12,772 | 1,854 | 668 | 9,996,000 | 2,000,000 | 3.2s | bash |
| move-module | 14 | 1 | 1 | ok | tool-calls | 15,363 | 2 | 14,626 | 735 | 365 | 9,996,000 | 2,000,000 | 2.0s | bash |
| move-module | 15 | 1 | 1 | ok | stop | 16,123 | 2 | 15,361 | 760 | 658 | 9,995,000 | 2,000,000 | 3.1s |  |

</details>

## 2026-12-13 · `353e873`

Command: `bun run eval --model claude-haiku-5-5 --task move-module --no-append`

| Model | Max output | Passed | Input tokens | Uncached input | Output tokens | Cost (USD) | Wall time | 429s | `length` stops |
| ----- | ---------- | ------ | ------------ | -------------- | ------------- | ---------- | --------- | ---- | -------------- |
| claude-haiku-5-5 | 128,000 | 1/1 (100%) | 201,258 | 34 | 15,818 | $0.02 | 1m 28s | 0 | 0 |

<details><summary>claude-haiku-5-5, max output 128,000: tasks and per-request data</summary>

| Task | Passed | Requests (model calls) | Tool calls (failed) | Compactions (failed) | 429s | Wall time | Error |
| ---- | ------ | ---------------------- | ------------------- | -------------------- | ---- | --------- | ----- |
| move-module | yes | 16 (16) | 18 (0) | 2 (0) | 0 | 1m 28s |  |

| Task | Request | Step | Attempt | Outcome | Finish | Input | Uncached input | Cache read | Cache write | Output | Input remaining | Output remaining | Time | Tool calls (✗ failed) |
| ---- | ------- | ---- | ------- | ------- | ------ | ----- | -------------- | ---------- | ----------- | ------ | --------------- | ---------------- | ---- | --------------------- |
| move-module | 1 | 1 | 1 | ok | tool-calls | 4,018 | 4 | 2,844 | 1,170 | 212 | 9,998,000 | 2,000,000 | 1.3s | bash |
| move-module | 2 | 1 | 1 | ok | tool-calls | 7,208 | 2 | 4,014 | 3,192 | 536 | 9,998,000 | 2,000,000 | 2.6s | bash |
| move-module | 3 | 1 | 1 | ok | tool-calls | 9,921 | 2 | 7,206 | 2,713 | 217 | 9,998,000 | 2,000,000 | 1.2s | bash |
| move-module | 4 | 1 | 1 | ok | tool-calls | 11,642 | 2 | 9,919 | 1,721 | 1,706 | 9,998,000 | 2,000,000 | 7.2s | write_file |
| move-module | 5 | 1 | 1 | ok | tool-calls | 13,364 | 2 | 11,640 | 1,722 | 605 | 9,997,000 | 2,000,000 | 2.4s | write_file, delete_file, write_file, bash |
| move-module | 6 | 1 | 1 | ok | tool-calls | 14,200 | 2 | 13,362 | 836 | 4,115 | 9,997,000 | 2,000,000 | 16.0s | bash |
| move-module | 7 | 1 | 1 | ok | tool-calls | 19,266 | 2 | 14,198 | 5,066 | 715 | 9,995,000 | 2,000,000 | 3.9s | bash |
| move-module | 8 | 1 | 1 | ok | tool-calls | 6,343 | 2 | 3,695 | 2,646 | 208 | 9,997,000 | 2,000,000 | 1.5s | bash |
| move-module | 9 | 1 | 1 | ok | tool-calls | 9,400 | 2 | 6,341 | 3,057 | 843 | 9,997,000 | 2,000,000 | 4.5s | bash |
| move-module | 10 | 1 | 1 | ok | tool-calls | 12,900 | 2 | 9,398 | 3,500 | 220 | 9,996,000 | 2,000,000 | 1.5s | bash |
| move-module | 11 | 1 | 1 | ok | tool-calls | 14,327 | 2 | 12,898 | 1,427 | 3,863 | 9,996,000 | 2,000,000 | 14.3s | bash |
| move-module | 12 | 1 | 1 | ok | tool-calls | 18,404 | 2 | 14,325 | 4,077 | 173 | 9,995,000 | 2,000,000 | 1.4s | bash |
| move-module | 13 | 1 | 1 | ok | tool-calls | 18,718 | 2 | 18,402 | 314 | 231 | 9,994,000 | 2,000,000 | 1.4s | bash |
| move-module | 14 | 1 | 1 | ok | tool-calls | 20,773 | 2 | 18,716 | 2,055 | 545 | 9,994,000 | 2,000,000 | 2.9s | bash |
| move-module | 15 | 1 | 1 | ok | tool-calls | 9,479 | 2 | 3,695 | 5,782 | 598 | 9,997,000 | 2,000,000 | 3.1s | bash |
| move-module | 16 | 1 | 1 | ok | stop | 11,295 | 2 | 9,477 | 1,816 | 1,031 | 9,996,000 | 2,000,000 | 4.9s |  |

</details>

## 2026-12-13 · `353e873`

Command: `bun run eval --model claude-haiku-5-5 --task move-module --no-append`

| Model | Max output | Passed | Input tokens | Uncached input | Output tokens | Cost (USD) | Wall time | 429s | `length` stops |
| ----- | ---------- | ------ | ------------ | -------------- | ------------- | ---------- | --------- | ---- | -------------- |
| claude-haiku-5-5 | 128,000 | 1/1 (100%) | 128,405 | 24 | 7,874 | $0.01 | 44.4s | 0 | 0 |

<details><summary>claude-haiku-5-5, max output 128,000: tasks and per-request data</summary>

| Task | Passed | Requests (model calls) | Tool calls (failed) | Compactions (failed) | 429s | Wall time | Error |
| ---- | ------ | ---------------------- | ------------------- | -------------------- | ---- | --------- | ----- |
| move-module | yes | 11 (11) | 11 (0) | 1 (0) | 0 | 44.4s |  |

| Task | Request | Step | Attempt | Outcome | Finish | Input | Uncached input | Cache read | Cache write | Output | Input remaining | Output remaining | Time | Tool calls (✗ failed) |
| ---- | ------- | ---- | ------- | ------- | ------ | ----- | -------------- | ---------- | ----------- | ------ | --------------- | ---------------- | ---- | --------------------- |
| move-module | 1 | 1 | 1 | ok | tool-calls | 4,018 | 4 | 2,844 | 1,170 | 186 | 9,998,000 | 2,000,000 | 1.1s | bash |
| move-module | 2 | 1 | 1 | ok | tool-calls | 7,182 | 2 | 4,014 | 3,166 | 461 | 9,998,000 | 2,000,000 | 2.4s | bash |
| move-module | 3 | 1 | 1 | ok | tool-calls | 10,830 | 2 | 7,180 | 3,648 | 178 | 9,998,000 | 2,000,000 | 1.0s | bash |
| move-module | 4 | 1 | 1 | ok | tool-calls | 12,652 | 2 | 10,828 | 1,822 | 3,249 | 9,998,000 | 2,000,000 | 12.3s | write_file, bash |
| move-module | 5 | 1 | 1 | ok | tool-calls | 16,215 | 2 | 12,650 | 3,563 | 371 | 9,996,000 | 2,000,000 | 2.5s | bash |
| move-module | 6 | 1 | 1 | ok | tool-calls | 19,626 | 2 | 16,213 | 3,411 | 1,007 | 9,996,000 | 2,000,000 | 3.9s | bash |
| move-module | 7 | 1 | 1 | ok | tool-calls | 6,606 | 2 | 3,695 | 2,909 | 313 | 9,997,000 | 2,000,000 | 1.7s | bash |
| move-module | 8 | 1 | 1 | ok | tool-calls | 10,440 | 2 | 6,604 | 3,834 | 755 | 9,997,000 | 2,000,000 | 3.6s | bash |
| move-module | 9 | 1 | 1 | ok | tool-calls | 12,761 | 2 | 10,438 | 2,321 | 596 | 9,996,000 | 2,000,000 | 3.0s | bash |
| move-module | 10 | 1 | 1 | ok | tool-calls | 13,540 | 2 | 12,759 | 779 | 369 | 9,996,000 | 2,000,000 | 2.3s | bash |
| move-module | 11 | 1 | 1 | ok | stop | 14,535 | 2 | 13,538 | 995 | 389 | 9,996,000 | 2,000,000 | 2.3s |  |

</details>

## 2026-12-13 · `353e873`

Command: `bun run eval --model claude-haiku-5-5 --task move-module --no-append`

| Model | Max output | Passed | Input tokens | Uncached input | Output tokens | Cost (USD) | Wall time | 429s | `length` stops |
| ----- | ---------- | ------ | ------------ | -------------- | ------------- | ---------- | --------- | ---- | -------------- |
| claude-haiku-5-5 | 128,000 | 1/1 (100%) | 133,328 | 24 | 9,104 | $0.01 | 48.7s | 0 | 0 |

<details><summary>claude-haiku-5-5, max output 128,000: tasks and per-request data</summary>

| Task | Passed | Requests (model calls) | Tool calls (failed) | Compactions (failed) | 429s | Wall time | Error |
| ---- | ------ | ---------------------- | ------------------- | -------------------- | ---- | --------- | ----- |
| move-module | yes | 11 (11) | 14 (0) | 1 (0) | 0 | 48.7s |  |

| Task | Request | Step | Attempt | Outcome | Finish | Input | Uncached input | Cache read | Cache write | Output | Input remaining | Output remaining | Time | Tool calls (✗ failed) |
| ---- | ------- | ---- | ------- | ------- | ------ | ----- | -------------- | ---------- | ----------- | ------ | --------------- | ---------------- | ---- | --------------------- |
| move-module | 1 | 1 | 1 | ok | tool-calls | 4,017 | 4 | 2,844 | 1,169 | 254 | 9,998,000 | 2,000,000 | 1.4s | bash, git_status |
| move-module | 2 | 1 | 1 | ok | tool-calls | 7,585 | 2 | 4,013 | 3,570 | 500 | 9,998,000 | 2,000,000 | 2.6s | bash |
| move-module | 3 | 1 | 1 | ok | tool-calls | 10,041 | 2 | 7,583 | 2,456 | 165 | 9,998,000 | 2,000,000 | 1.1s | bash |
| move-module | 4 | 1 | 1 | ok | tool-calls | 11,143 | 2 | 10,039 | 1,102 | 1,762 | 9,998,000 | 2,000,000 | 7.6s | bash |
| move-module | 5 | 1 | 1 | ok | tool-calls | 14,071 | 2 | 11,141 | 2,928 | 1,921 | 9,997,000 | 2,000,000 | 6.9s | write_file, write_file, write_file, bash |
| move-module | 6 | 1 | 1 | ok | tool-calls | 16,215 | 2 | 14,069 | 2,144 | 395 | 9,996,000 | 2,000,000 | 2.4s | bash |
| move-module | 7 | 1 | 1 | ok | tool-calls | 16,710 | 2 | 16,213 | 495 | 776 | 9,996,000 | 2,000,000 | 2.9s | bash |
| move-module | 8 | 1 | 1 | ok | tool-calls | 17,840 | 2 | 16,708 | 1,130 | 466 | 9,995,000 | 2,000,000 | 2.7s | bash |
| move-module | 9 | 1 | 1 | ok | tool-calls | 18,410 | 2 | 17,838 | 570 | 1,959 | 9,995,000 | 2,000,000 | 7.2s | bash |
| move-module | 10 | 1 | 1 | ok | tool-calls | 8,384 | 2 | 3,694 | 4,688 | 371 | 9,996,000 | 2,000,000 | 2.0s | bash |
| move-module | 11 | 1 | 1 | ok | stop | 8,912 | 2 | 8,382 | 528 | 535 | 9,996,000 | 2,000,000 | 2.5s |  |

</details>

## 2026-12-13 · `353e873`

Command: `bun run eval --model claude-haiku-5-5 --task move-module --no-append`

| Model | Max output | Passed | Input tokens | Uncached input | Output tokens | Cost (USD) | Wall time | 429s | `length` stops |
| ----- | ---------- | ------ | ------------ | -------------- | ------------- | ---------- | --------- | ---- | -------------- |
| claude-haiku-5-5 | 128,000 | 1/1 (100%) | 119,559 | 22 | 7,257 | $0.01 | 41.7s | 0 | 0 |

<details><summary>claude-haiku-5-5, max output 128,000: tasks and per-request data</summary>

| Task | Passed | Requests (model calls) | Tool calls (failed) | Compactions (failed) | 429s | Wall time | Error |
| ---- | ------ | ---------------------- | ------------------- | -------------------- | ---- | --------- | ----- |
| move-module | yes | 10 (10) | 9 (0) | 1 (0) | 0 | 41.7s |  |

| Task | Request | Step | Attempt | Outcome | Finish | Input | Uncached input | Cache read | Cache write | Output | Input remaining | Output remaining | Time | Tool calls (✗ failed) |
| ---- | ------- | ---- | ------- | ------- | ------ | ----- | -------------- | ---------- | ----------- | ------ | --------------- | ---------------- | ---- | --------------------- |
| move-module | 1 | 1 | 1 | ok | tool-calls | 4,019 | 4 | 2,844 | 1,171 | 186 | 9,998,000 | 2,000,000 | 1.1s | bash |
| move-module | 2 | 1 | 1 | ok | tool-calls | 7,383 | 2 | 4,015 | 3,366 | 379 | 9,998,000 | 2,000,000 | 2.1s | bash |
| move-module | 3 | 1 | 1 | ok | tool-calls | 14,655 | 2 | 7,381 | 7,272 | 1,837 | 9,998,000 | 2,000,000 | 8.4s | bash |
| move-module | 4 | 1 | 1 | ok | tool-calls | 16,982 | 2 | 14,653 | 2,327 | 469 | 9,997,000 | 2,000,000 | 1.9s | write_file |
| move-module | 5 | 1 | 1 | ok | tool-calls | 17,467 | 2 | 16,980 | 485 | 2,031 | 9,997,000 | 2,000,000 | 7.5s | bash |
| move-module | 6 | 1 | 1 | ok | tool-calls | 19,630 | 2 | 17,465 | 2,163 | 658 | 9,996,000 | 2,000,000 | 3.1s | bash |
| move-module | 7 | 1 | 1 | ok | tool-calls | 7,325 | 2 | 3,696 | 3,627 | 512 | 9,997,000 | 2,000,000 | 2.7s | bash |
| move-module | 8 | 1 | 1 | ok | tool-calls | 9,919 | 2 | 7,323 | 2,594 | 569 | 9,997,000 | 2,000,000 | 2.6s | bash |
| move-module | 9 | 1 | 1 | ok | tool-calls | 10,909 | 2 | 9,917 | 990 | 211 | 9,996,000 | 2,000,000 | 1.7s | bash |
| move-module | 10 | 1 | 1 | ok | stop | 11,270 | 2 | 10,907 | 361 | 405 | 9,996,000 | 2,000,000 | 1.9s |  |

</details>

## 2026-12-13 · `726b298-dirty`

Command: `bun run eval`

| Model | Max output | Passed | Input tokens | Uncached input | Output tokens | Cost (USD) | Wall time | 429s | `length` stops |
| ----- | ---------- | ------ | ------------ | -------------- | ------------- | ---------- | --------- | ---- | -------------- |
| claude-haiku-5-5 | 128,000 | 9/9 (100%) | 363,060 | 120 | 26,319 | $0.03 | 2m 20s | 0 | 0 |

<details><summary>claude-haiku-5-5, max output 128,000: tasks and per-request data</summary>

| Task | Passed | Requests (model calls) | Tool calls (failed) | Compactions (failed) | Checks | 429s | Wall time | Error |
| ---- | ------ | ---------------------- | ------------------- | -------------------- | ------ | ---- | --------- | ----- |
| config-question | yes | 4 (4) | 8 (0) | 0 (0) | - | 0 | 6.2s |  |
| fix-failing-test | yes | 3 (3) | 3 (0) | 0 (0) | passed | 0 | 5.1s |  |
| long-file | yes | 4 (4) | 4 (0) | 0 (0) | no-tests | 0 | 13.0s |  |
| missing-user | yes | 5 (5) | 12 (0) | 0 (0) | passed | 0 | 12.5s |  |
| move-module | yes | 11 (11) | 10 (0) | 1 (0) | passed | 0 | 52.2s |  |
| multi-turn | yes | 8 (8) | 14 (0) | 0 (0) | passed | 0 | 20.6s |  |
| rename-across-files | yes | 6 (6) | 7 (0) | 0 (0) | passed | 0 | 10.1s |  |
| shapes-perimeter | yes | 4 (4) | 11 (0) | 0 (0) | passed | 0 | 10.9s |  |
| whitespace-edit | yes | 4 (4) | 5 (0) | 0 (0) | passed | 0 | 9.5s |  |

| Task | Request | Step | Attempt | Outcome | Finish | Input | Uncached input | Cache read | Cache write | Output | Input remaining | Output remaining | Time | Tool calls (✗ failed) |
| ---- | ------- | ---- | ------- | ------- | ------ | ----- | -------------- | ---------- | ----------- | ------ | --------------- | ---------------- | ---- | --------------------- |
| config-question | 1 | 1 | 1 | ok | tool-calls | 2,571 | 4 | 0 | 2,567 | 179 | 9,999,000 | 2,000,000 | 1.5s | grep, glob |
| config-question | 2 | 1 | 1 | ok | tool-calls | 3,386 | 2 | 2,567 | 817 | 256 | 9,999,000 | 2,000,000 | 1.2s | read_file, read_file, read_file, read_file, read_file |
| config-question | 3 | 1 | 1 | ok | tool-calls | 4,440 | 2 | 3,384 | 1,054 | 233 | 9,999,000 | 2,000,000 | 1.9s | grep |
| config-question | 4 | 1 | 1 | ok | stop | 4,692 | 2 | 4,438 | 252 | 255 | 9,999,000 | 2,000,000 | 1.4s |  |
| fix-failing-test | 1 | 1 | 1 | ok | tool-calls | 3,816 | 4 | 0 | 3,812 | 99 | 9,998,000 | 2,000,000 | 0.8s | bash |
| fix-failing-test | 2 | 1 | 1 | ok | tool-calls | 5,047 | 2 | 3,812 | 1,233 | 437 | 9,998,000 | 2,000,000 | 2.1s | write_file, bash |
| fix-failing-test | 3 | 1 | 1 | ok | stop | 5,634 | 2 | 5,045 | 587 | 239 | 9,998,000 | 2,000,000 | 1.5s |  |
| long-file | 1 | 1 | 1 | ok | tool-calls | 3,873 | 4 | 2,844 | 1,025 | 91 | 9,998,000 | 2,000,000 | 1.0s | read_file |
| long-file | 2 | 1 | 1 | ok | tool-calls | 4,056 | 2 | 3,869 | 185 | 2,628 | 9,998,000 | 2,000,000 | 8.1s | write_file, bash |
| long-file | 3 | 1 | 1 | ok | tool-calls | 6,914 | 2 | 4,054 | 2,858 | 361 | 9,997,000 | 2,000,000 | 2.0s | bash |
| long-file | 4 | 1 | 1 | ok | stop | 7,345 | 2 | 6,912 | 431 | 188 | 9,997,000 | 2,000,000 | 1.2s |  |
| missing-user | 1 | 1 | 1 | ok | tool-calls | 3,837 | 4 | 2,844 | 989 | 171 | 9,998,000 | 2,000,000 | 1.1s | read_file, read_file, grep |
| missing-user | 2 | 1 | 1 | ok | tool-calls | 5,040 | 2 | 3,833 | 1,205 | 294 | 9,998,000 | 2,000,000 | 1.5s | read_file, read_file, read_file |
| missing-user | 3 | 1 | 1 | ok | tool-calls | 5,753 | 2 | 5,038 | 713 | 1,299 | 9,998,000 | 2,000,000 | 4.7s | edit_file, edit_file, edit_file, edit_file, edit_file |
| missing-user | 4 | 1 | 1 | ok | tool-calls | 7,228 | 2 | 5,751 | 1,475 | 138 | 9,997,000 | 2,000,000 | 1.0s | bash |
| missing-user | 5 | 1 | 1 | ok | stop | 7,484 | 2 | 7,226 | 256 | 226 | 9,997,000 | 2,000,000 | 1.5s |  |
| move-module | 1 | 1 | 1 | ok | tool-calls | 4,047 | 4 | 2,844 | 1,199 | 170 | 9,998,000 | 2,000,000 | 1.1s | bash |
| move-module | 2 | 1 | 1 | ok | tool-calls | 7,192 | 2 | 4,043 | 3,147 | 446 | 9,998,000 | 2,000,000 | 2.4s | bash |
| move-module | 3 | 1 | 1 | ok | tool-calls | 10,336 | 2 | 7,190 | 3,144 | 1,954 | 9,998,000 | 2,000,000 | 8.9s | bash |
| move-module | 4 | 1 | 1 | ok | tool-calls | 12,976 | 2 | 10,334 | 2,640 | 650 | 9,997,000 | 2,000,000 | 2.6s | bash |
| move-module | 5 | 1 | 1 | ok | tool-calls | 13,717 | 2 | 12,974 | 741 | 2,882 | 9,996,000 | 2,000,000 | 9.7s | bash |
| move-module | 6 | 1 | 1 | ok | tool-calls | 16,653 | 2 | 13,715 | 2,936 | 863 | 9,995,000 | 2,000,000 | 3.3s | bash |
| move-module | 7 | 1 | 1 | ok | tool-calls | 17,638 | 2 | 16,651 | 985 | 554 | 9,995,000 | 2,000,000 | 2.8s | edit_file |
| move-module | 8 | 1 | 1 | ok | tool-calls | 18,205 | 2 | 17,636 | 567 | 228 | 9,995,000 | 2,000,000 | 1.3s | bash |
| move-module | 9 | 1 | 1 | ok | tool-calls | 20,508 | 2 | 18,203 | 2,303 | 596 | 9,994,000 | 2,000,000 | 3.0s | bash |
| move-module | 10 | 1 | 1 | ok | tool-calls | 8,333 | 2 | 3,724 | 4,607 | 410 | 9,997,000 | 2,000,000 | 2.3s | bash |
| move-module | 11 | 1 | 1 | ok | stop | 10,455 | 2 | 8,331 | 2,122 | 652 | 9,997,000 | 2,000,000 | 3.1s |  |
| multi-turn | 1 | 1 | 1 | ok | tool-calls | 3,846 | 4 | 2,844 | 998 | 151 | 9,998,000 | 2,000,000 | 0.9s | read_file, read_file, read_file |
| multi-turn | 2 | 1 | 1 | ok | tool-calls | 4,755 | 2 | 3,842 | 911 | 828 | 9,998,000 | 2,000,000 | 2.9s | edit_file, edit_file, edit_file, bash |
| multi-turn | 3 | 1 | 1 | ok | stop | 5,864 | 2 | 4,753 | 1,109 | 340 | 9,998,000 | 2,000,000 | 1.9s |  |
| multi-turn | 4 | 1 | 1 | ok | tool-calls | 6,323 | 4 | 5,862 | 457 | 754 | 9,998,000 | 2,000,000 | 2.9s | edit_file, edit_file, bash |
| multi-turn | 5 | 1 | 1 | ok | stop | 7,278 | 2 | 6,319 | 957 | 178 | 9,997,000 | 2,000,000 | 1.2s |  |
| multi-turn | 6 | 1 | 1 | ok | tool-calls | 7,610 | 4 | 7,276 | 330 | 170 | 9,997,000 | 2,000,000 | 2.0s | grep |
| multi-turn | 7 | 1 | 1 | ok | tool-calls | 9,937 | 2 | 7,606 | 2,329 | 1,650 | 9,997,000 | 2,000,000 | 5.1s | write_file, write_file, bash |
| multi-turn | 8 | 1 | 1 | ok | stop | 11,801 | 2 | 9,935 | 1,864 | 278 | 9,996,000 | 2,000,000 | 1.6s |  |
| rename-across-files | 1 | 1 | 1 | ok | tool-calls | 3,874 | 4 | 2,844 | 1,026 | 96 | 9,998,000 | 2,000,000 | 0.8s | grep, git_status |
| rename-across-files | 2 | 1 | 1 | ok | tool-calls | 5,205 | 2 | 3,870 | 1,333 | 331 | 9,998,000 | 2,000,000 | 2.0s | bash |
| rename-across-files | 3 | 1 | 1 | ok | tool-calls | 6,068 | 2 | 5,203 | 863 | 308 | 9,998,000 | 2,000,000 | 2.3s | git_status, bash |
| rename-across-files | 4 | 1 | 1 | ok | tool-calls | 6,906 | 2 | 6,066 | 838 | 397 | 9,998,000 | 2,000,000 | 2.3s | bash |
| rename-across-files | 5 | 1 | 1 | ok | tool-calls | 7,421 | 2 | 6,904 | 515 | 27 | 9,998,000 | 2,000,000 | 0.6s | git_diff |
| rename-across-files | 6 | 1 | 1 | ok | stop | 9,051 | 2 | 7,419 | 1,630 | 258 | 9,998,000 | 2,000,000 | 1.4s |  |
| shapes-perimeter | 1 | 1 | 1 | ok | tool-calls | 3,942 | 4 | 2,844 | 1,094 | 143 | 9,998,000 | 2,000,000 | 1.0s | bash |
| shapes-perimeter | 2 | 1 | 1 | ok | tool-calls | 5,039 | 2 | 3,938 | 1,099 | 1,673 | 9,998,000 | 2,000,000 | 5.8s | write_file, write_file, write_file, write_file, write_file, write_file, write_file, bash |
| shapes-perimeter | 3 | 1 | 1 | ok | tool-calls | 7,097 | 2 | 5,037 | 2,058 | 215 | 9,997,000 | 2,000,000 | 1.2s | edit_file, bash |
| shapes-perimeter | 4 | 1 | 1 | ok | stop | 7,573 | 2 | 7,095 | 476 | 251 | 9,997,000 | 2,000,000 | 1.3s |  |
| whitespace-edit | 1 | 1 | 1 | ok | tool-calls | 3,965 | 4 | 2,844 | 1,117 | 178 | 9,998,000 | 2,000,000 | 1.1s | read_file, read_file, bash |
| whitespace-edit | 2 | 1 | 1 | ok | tool-calls | 4,964 | 2 | 3,961 | 1,001 | 1,051 | 9,998,000 | 2,000,000 | 4.2s | bash |
| whitespace-edit | 3 | 1 | 1 | ok | tool-calls | 6,229 | 2 | 4,962 | 1,265 | 239 | 9,998,000 | 2,000,000 | 1.5s | bash |
| whitespace-edit | 4 | 1 | 1 | ok | stop | 7,136 | 2 | 6,227 | 907 | 304 | 9,998,000 | 2,000,000 | 1.9s |  |

</details>

## 2026-12-13 · `80a4d2c`

Command: `bun run eval --runs 20 --checks on --checks off --task coupon-expiry --task return-fee --task opening-hours`

| Model | Checks | Max output | Passed | Input tokens | Uncached input | Output tokens | Cost (USD) | Wall time | 429s | `length` stops |
| ----- | ------ | ---------- | ------ | ------------ | -------------- | ------------- | ---------- | --------- | ---- | -------------- |
| claude-haiku-5-5 | on | 128,000 | 60/60 (100%) | 2,074,444 | 938 | 126,508 | $0.11 | 12m 32s | 0 | 0 |
| claude-haiku-5-5 | off | 128,000 | 36/60 (60%) | 1,445,505 | 652 | 108,157 | $0.10 | 9m 58s | 0 | 0 |

| Task | Model | Checks | Passed | First check failed | Fixed after it | Cost per run (USD) | Time per run |
| ---- | ----- | ------ | ------ | ------------------ | -------------- | ------------------ | ------------ |
| coupon-expiry | claude-haiku-5-5 | on | 20/20 (100%) | 20 | 20 | $0.0020 | 12.6s |
| coupon-expiry | claude-haiku-5-5 | off | 1/20 (5%) | - | - | $0.0012 | 7.2s |
| opening-hours | claude-haiku-5-5 | on | 20/20 (100%) | 8 | 8 | $0.0016 | 12.0s |
| opening-hours | claude-haiku-5-5 | off | 20/20 (100%) | - | - | $0.0016 | 11.2s |
| return-fee | claude-haiku-5-5 | on | 20/20 (100%) | 20 | 20 | $0.0021 | 13.0s |
| return-fee | claude-haiku-5-5 | off | 15/20 (75%) | - | - | $0.0019 | 11.6s |

## 2026-12-14 · `0be79ac-dirty`

Command: `bun run eval --runs 3`

| Model | Checks | Max output | Passed | Input tokens | Uncached input | Output tokens | Cost (USD) | Wall time | 429s | `length` stops |
| ----- | ------ | ---------- | ------ | ------------ | -------------- | ------------- | ---------- | --------- | ---- | -------------- |
| claude-haiku-5-5 | on | 128,000 | 36/36 (100%) | 1,341,514 | 498 | 94,517 | $0.09 | 9m 5s | 0 | 0 |

| Task | Model | Checks | Passed | First check failed | Fixed after it | Cost per run (USD) | Time per run |
| ---- | ----- | ------ | ------ | ------------------ | -------------- | ------------------ | ------------ |
| config-question | claude-haiku-5-5 | on | 3/3 (100%) | 0 | 0 | $0.0011 | 5.7s |
| coupon-expiry | claude-haiku-5-5 | on | 3/3 (100%) | 3 | 3 | $0.0020 | 13.2s |
| fix-failing-test | claude-haiku-5-5 | on | 3/3 (100%) | 0 | 0 | $0.0009 | 5.5s |
| long-file | claude-haiku-5-5 | on | 3/3 (100%) | 3 | 3 | $0.0027 | 16.7s |
| missing-user | claude-haiku-5-5 | on | 3/3 (100%) | 0 | 0 | $0.0018 | 12.7s |
| move-module | claude-haiku-5-5 | on | 3/3 (100%) | 0 | 0 | $0.0104 | 55.2s |
| multi-turn | claude-haiku-5-5 | on | 3/3 (100%) | 0 | 0 | $0.0039 | 21.7s |
| opening-hours | claude-haiku-5-5 | on | 3/3 (100%) | 0 | 0 | $0.0014 | 10.4s |
| rename-across-files | claude-haiku-5-5 | on | 3/3 (100%) | 0 | 0 | $0.0015 | 9.3s |
| return-fee | claude-haiku-5-5 | on | 3/3 (100%) | 3 | 3 | $0.0020 | 12.8s |
| shapes-perimeter | claude-haiku-5-5 | on | 3/3 (100%) | 0 | 0 | $0.0014 | 8.4s |
| whitespace-edit | claude-haiku-5-5 | on | 3/3 (100%) | 0 | 0 | $0.0016 | 9.9s |

## 2026-12-14 · `0be79ac-dirty`

Command: `bun run eval --runs 3`

| Model | Checks | Max output | Passed | Input tokens | Uncached input | Output tokens | Cost (USD) | Wall time | 429s | `length` stops |
| ----- | ------ | ---------- | ------ | ------------ | -------------- | ------------- | ---------- | --------- | ---- | -------------- |
| claude-haiku-5-5 | on | 128,000 | 36/36 (100%) | 1,385,672 | 504 | 95,780 | $0.09 | 9m 6s | 0 | 0 |

| Task | Model | Checks | Passed | First check failed | Fixed after it | Cost per run (USD) | Time per run |
| ---- | ----- | ------ | ------ | ------------------ | -------------- | ------------------ | ------------ |
| config-question | claude-haiku-5-5 | on | 3/3 (100%) | 0 | 0 | $0.0011 | 5.4s |
| coupon-expiry | claude-haiku-5-5 | on | 3/3 (100%) | 3 | 3 | $0.0021 | 13.8s |
| fix-failing-test | claude-haiku-5-5 | on | 3/3 (100%) | 0 | 0 | $0.0008 | 5.1s |
| long-file | claude-haiku-5-5 | on | 3/3 (100%) | 3 | 3 | $0.0026 | 15.4s |
| missing-user | claude-haiku-5-5 | on | 3/3 (100%) | 0 | 0 | $0.0019 | 13.8s |
| move-module | claude-haiku-5-5 | on | 3/3 (100%) | 0 | 0 | $0.0089 | 45.2s |
| multi-turn | claude-haiku-5-5 | on | 3/3 (100%) | 0 | 0 | $0.0036 | 20.4s |
| opening-hours | claude-haiku-5-5 | on | 3/3 (100%) | 2 | 2 | $0.0019 | 14.2s |
| rename-across-files | claude-haiku-5-5 | on | 3/3 (100%) | 0 | 0 | $0.0018 | 11.8s |
| return-fee | claude-haiku-5-5 | on | 3/3 (100%) | 3 | 3 | $0.0020 | 13.6s |
| shapes-perimeter | claude-haiku-5-5 | on | 3/3 (100%) | 0 | 0 | $0.0018 | 10.7s |
| whitespace-edit | claude-haiku-5-5 | on | 3/3 (100%) | 0 | 0 | $0.0020 | 12.5s |

## 2026-12-14 · `b4c0c8d-dirty`

Command: `bun run eval --runs 3`

| Model | Checks | Max output | Passed | Input tokens | Uncached input | Output tokens | Cost (USD) | Wall time | 429s | `length` stops |
| ----- | ------ | ---------- | ------ | ------------ | -------------- | ------------- | ---------- | --------- | ---- | -------------- |
| claude-haiku-5-5 | on | 128,000 | 36/36 (100%) | 1,426,789 | 512 | 97,793 | $0.10 | 9m 49s | 0 | 0 |

| Task | Model | Checks | Passed | First check failed | Fixed after it | Cost per run (USD) | Time per run |
| ---- | ----- | ------ | ------ | ------------------ | -------------- | ------------------ | ------------ |
| config-question | claude-haiku-5-5 | on | 3/3 (100%) | 0 | 0 | $0.0011 | 5.1s |
| coupon-expiry | claude-haiku-5-5 | on | 3/3 (100%) | 3 | 3 | $0.0022 | 14.5s |
| fix-failing-test | claude-haiku-5-5 | on | 3/3 (100%) | 0 | 0 | $0.0009 | 5.5s |
| long-file | claude-haiku-5-5 | on | 3/3 (100%) | 3 | 3 | $0.0027 | 16.9s |
| missing-user | claude-haiku-5-5 | on | 3/3 (100%) | 0 | 0 | $0.0018 | 12.6s |
| move-module | claude-haiku-5-5 | on | 3/3 (100%) | 0 | 0 | $0.0102 | 56.3s |
| multi-turn | claude-haiku-5-5 | on | 3/3 (100%) | 0 | 0 | $0.0037 | 21.7s |
| opening-hours | claude-haiku-5-5 | on | 3/3 (100%) | 2 | 2 | $0.0019 | 15.5s |
| rename-across-files | claude-haiku-5-5 | on | 3/3 (100%) | 0 | 0 | $0.0013 | 7.7s |
| return-fee | claude-haiku-5-5 | on | 3/3 (100%) | 3 | 3 | $0.0022 | 15.2s |
| shapes-perimeter | claude-haiku-5-5 | on | 3/3 (100%) | 0 | 0 | $0.0020 | 11.5s |
| whitespace-edit | claude-haiku-5-5 | on | 3/3 (100%) | 0 | 0 | $0.0022 | 13.8s |

## 2026-12-15 · `7d541e5`

Command: `bun run eval --model claude-haiku-5-5`

The first run with the macOS sandbox on (ADR-0017). No task asked to leave it (`outsideSandbox`), and no command was stopped by it. The one question was `rm -f` in move-module, asked about as before.

| Model | Checks | Max output | Passed | Input tokens | Uncached input | Output tokens | Cost (USD) | Wall time | 429s | `length` stops |
| ----- | ------ | ---------- | ------ | ------------ | -------------- | ------------- | ---------- | --------- | ---- | -------------- |
| claude-haiku-5-5 | on | 128,000 | 12/12 (100%) | 448,356 | 160 | 31,132 | $0.03 | 2m 57s | 0 | 0 |

<details><summary>claude-haiku-5-5, checks on, max output 128,000: tasks and per-request data</summary>

| Task | Passed | Requests (model calls) | Tool calls (failed) | Compactions (failed) | Checks | 429s | Wall time | Error |
| ---- | ------ | ---------------------- | ------------------- | -------------------- | ------ | ---- | --------- | ----- |
| config-question | yes | 3 (3) | 7 (0) | 0 (0) | - | 0 | 4.6s |  |
| coupon-expiry | yes | 6 (6) | 11 (0) | 0 (0) | passed, 1 fix round | 0 | 13.3s |  |
| fix-failing-test | yes | 3 (3) | 3 (0) | 0 (0) | passed | 0 | 5.0s |  |
| long-file | yes | 5 (5) | 5 (0) | 0 (0) | failed, 1 fix round | 0 | 17.4s |  |
| missing-user | yes | 4 (4) | 11 (0) | 0 (0) | passed | 0 | 13.8s |  |
| move-module | yes | 9 (9) | 8 (0) | 1 (0) | passed | 0 | 48.0s |  |
| multi-turn | yes | 8 (8) | 14 (0) | 0 (0) | passed | 0 | 20.9s |  |
| opening-hours | yes | 5 (5) | 7 (0) | 0 (0) | passed | 0 | 12.5s |  |
| rename-across-files | yes | 5 (5) | 5 (0) | 0 (0) | passed | 0 | 8.4s |  |
| return-fee | yes | 7 (7) | 9 (0) | 0 (0) | passed, 1 fix round | 0 | 14.0s |  |
| shapes-perimeter | yes | 4 (4) | 3 (0) | 0 (0) | passed | 0 | 9.1s |  |
| whitespace-edit | yes | 4 (4) | 5 (0) | 0 (0) | passed | 0 | 10.3s |  |

| Task | Request | Step | Attempt | Outcome | Finish | Input | Uncached input | Cache read | Cache write | Output | Input remaining | Output remaining | Time | Tool calls (✗ failed) |
| ---- | ------- | ---- | ------- | ------- | ------ | ----- | -------------- | ---------- | ----------- | ------ | --------------- | ---------------- | ---- | --------------------- |
| config-question | 1 | 1 | 1 | ok | tool-calls | 2,572 | 4 | 0 | 2,568 | 181 | 9,999,000 | 2,000,000 | 1.5s | grep, list_directory |
| config-question | 2 | 1 | 1 | ok | tool-calls | 3,498 | 2 | 2,568 | 928 | 256 | 9,999,000 | 2,000,000 | 1.3s | read_file, read_file, read_file, read_file, read_file |
| config-question | 3 | 1 | 1 | ok | stop | 4,552 | 2 | 3,496 | 1,054 | 265 | 9,999,000 | 2,000,000 | 1.6s |  |
| coupon-expiry | 1 | 1 | 1 | ok | tool-calls | 4,198 | 4 | 0 | 4,194 | 111 | 9,998,000 | 2,000,000 | 0.9s | read_file, read_file |
| coupon-expiry | 2 | 1 | 1 | ok | tool-calls | 4,841 | 2 | 4,194 | 645 | 689 | 9,998,000 | 2,000,000 | 2.7s | edit_file, edit_file, bash |
| coupon-expiry | 3 | 1 | 1 | ok | stop | 5,823 | 2 | 4,839 | 982 | 178 | 9,998,000 | 2,000,000 | 1.4s |  |
| coupon-expiry | 4 | 1 | 1 | ok | tool-calls | 6,220 | 4 | 5,821 | 395 | 92 | 9,997,000 | 2,000,000 | 1.7s | read_file |
| coupon-expiry | 5 | 1 | 1 | ok | tool-calls | 6,448 | 2 | 6,216 | 230 | 1,024 | 9,997,000 | 2,000,000 | 3.7s | edit_file, edit_file, edit_file, edit_file, bash |
| coupon-expiry | 6 | 1 | 1 | ok | stop | 7,734 | 2 | 6,446 | 1,286 | 120 | 9,997,000 | 2,000,000 | 1.5s |  |
| fix-failing-test | 1 | 1 | 1 | ok | tool-calls | 4,081 | 4 | 2,983 | 1,094 | 93 | 9,998,000 | 2,000,000 | 0.9s | bash |
| fix-failing-test | 2 | 1 | 1 | ok | tool-calls | 5,255 | 2 | 4,077 | 1,176 | 404 | 9,998,000 | 2,000,000 | 1.9s | write_file, bash |
| fix-failing-test | 3 | 1 | 1 | ok | stop | 5,809 | 2 | 5,253 | 554 | 252 | 9,998,000 | 2,000,000 | 1.5s |  |
| long-file | 1 | 1 | 1 | ok | tool-calls | 4,137 | 4 | 2,983 | 1,150 | 157 | 9,998,000 | 2,000,000 | 1.3s | read_file, read_file |
| long-file | 2 | 1 | 1 | ok | tool-calls | 4,530 | 2 | 4,133 | 395 | 3,312 | 9,998,000 | 2,000,000 | 10.8s | write_file, bash |
| long-file | 3 | 1 | 1 | ok | tool-calls | 8,052 | 2 | 4,528 | 3,522 | 279 | 9,997,000 | 2,000,000 | 1.6s | bash |
| long-file | 4 | 1 | 1 | ok | stop | 8,379 | 2 | 8,050 | 327 | 172 | 9,997,000 | 2,000,000 | 1.3s |  |
| long-file | 5 | 1 | 1 | ok | stop | 8,797 | 4 | 8,377 | 416 | 223 | 9,996,000 | 2,000,000 | 1.8s |  |
| missing-user | 1 | 1 | 1 | ok | tool-calls | 4,102 | 4 | 2,983 | 1,115 | 171 | 9,998,000 | 2,000,000 | 1.3s | read_file, read_file, grep |
| missing-user | 2 | 1 | 1 | ok | tool-calls | 5,311 | 2 | 4,098 | 1,211 | 456 | 9,998,000 | 2,000,000 | 3.3s | read_file, read_file, bash |
| missing-user | 3 | 1 | 1 | ok | tool-calls | 6,334 | 2 | 5,309 | 1,023 | 1,140 | 9,998,000 | 2,000,000 | 3.9s | edit_file, edit_file, edit_file, edit_file, bash |
| missing-user | 4 | 1 | 1 | ok | stop | 7,769 | 2 | 6,332 | 1,435 | 266 | 9,997,000 | 2,000,000 | 2.1s |  |
| move-module | 1 | 1 | 1 | ok | tool-calls | 4,311 | 4 | 2,983 | 1,324 | 214 | 9,998,000 | 2,000,000 | 1.3s | bash |
| move-module | 2 | 1 | 1 | ok | tool-calls | 7,500 | 2 | 4,307 | 3,191 | 469 | 9,998,000 | 2,000,000 | 2.8s | bash |
| move-module | 3 | 1 | 1 | ok | tool-calls | 15,266 | 2 | 7,498 | 7,766 | 257 | 9,998,000 | 2,000,000 | 1.5s | bash |
| move-module | 4 | 1 | 1 | ok | tool-calls | 15,898 | 2 | 15,264 | 632 | 4,010 | 9,997,000 | 2,000,000 | 15.5s | bash |
| move-module | 5 | 1 | 1 | ok | tool-calls | 19,952 | 2 | 15,896 | 4,054 | 951 | 9,995,000 | 2,000,000 | 3.5s | bash |
| move-module | 6 | 1 | 1 | ok | tool-calls | 7,308 | 2 | 3,988 | 3,318 | 445 | 9,996,000 | 2,000,000 | 2.9s | bash |
| move-module | 7 | 1 | 1 | ok | tool-calls | 15,809 | 2 | 7,306 | 8,501 | 525 | 9,996,000 | 2,000,000 | 2.6s | bash |
| move-module | 8 | 1 | 1 | ok | tool-calls | 16,615 | 2 | 15,807 | 806 | 439 | 9,996,000 | 2,000,000 | 2.8s | bash |
| move-module | 9 | 1 | 1 | ok | stop | 17,760 | 2 | 16,613 | 1,145 | 478 | 9,996,000 | 2,000,000 | 2.4s |  |
| multi-turn | 1 | 1 | 1 | ok | tool-calls | 4,110 | 4 | 2,983 | 1,123 | 151 | 9,998,000 | 2,000,000 | 1.0s | read_file, read_file, read_file |
| multi-turn | 2 | 1 | 1 | ok | tool-calls | 5,019 | 2 | 4,106 | 911 | 805 | 9,998,000 | 2,000,000 | 2.9s | edit_file, edit_file, edit_file, bash |
| multi-turn | 3 | 1 | 1 | ok | stop | 6,126 | 2 | 5,017 | 1,107 | 202 | 9,998,000 | 2,000,000 | 1.3s |  |
| multi-turn | 4 | 1 | 1 | ok | tool-calls | 6,447 | 4 | 6,124 | 319 | 736 | 9,998,000 | 2,000,000 | 2.9s | edit_file, edit_file, bash |
| multi-turn | 5 | 1 | 1 | ok | stop | 7,485 | 2 | 6,443 | 1,040 | 194 | 9,997,000 | 2,000,000 | 1.3s |  |
| multi-turn | 6 | 1 | 1 | ok | tool-calls | 7,833 | 4 | 7,483 | 346 | 271 | 9,997,000 | 2,000,000 | 2.6s | grep |
| multi-turn | 7 | 1 | 1 | ok | tool-calls | 10,258 | 2 | 7,829 | 2,427 | 1,641 | 9,997,000 | 2,000,000 | 5.3s | write_file, write_file, bash |
| multi-turn | 8 | 1 | 1 | ok | stop | 12,247 | 2 | 10,256 | 1,989 | 312 | 9,996,000 | 2,000,000 | 1.7s |  |
| opening-hours | 1 | 1 | 1 | ok | tool-calls | 4,182 | 4 | 2,983 | 1,195 | 92 | 9,998,000 | 2,000,000 | 1.0s | bash |
| opening-hours | 2 | 1 | 1 | ok | tool-calls | 4,780 | 2 | 4,178 | 600 | 807 | 9,998,000 | 2,000,000 | 3.1s | edit_file, bash |
| opening-hours | 3 | 1 | 1 | ok | tool-calls | 6,010 | 2 | 4,778 | 1,230 | 318 | 9,998,000 | 2,000,000 | 1.6s | edit_file, bash |
| opening-hours | 4 | 1 | 1 | ok | tool-calls | 6,663 | 2 | 6,008 | 653 | 443 | 9,998,000 | 2,000,000 | 2.1s | edit_file, bash |
| opening-hours | 5 | 1 | 1 | ok | stop | 7,259 | 2 | 6,661 | 596 | 205 | 9,997,000 | 2,000,000 | 1.5s |  |
| rename-across-files | 1 | 1 | 1 | ok | tool-calls | 4,139 | 4 | 2,983 | 1,152 | 96 | 9,998,000 | 2,000,000 | 0.8s | grep, git_status |
| rename-across-files | 2 | 1 | 1 | ok | tool-calls | 5,481 | 2 | 4,135 | 1,344 | 361 | 9,998,000 | 2,000,000 | 2.1s | bash |
| rename-across-files | 3 | 1 | 1 | ok | tool-calls | 6,351 | 2 | 5,479 | 870 | 515 | 9,998,000 | 2,000,000 | 2.8s | bash |
| rename-across-files | 4 | 1 | 1 | ok | tool-calls | 6,980 | 2 | 6,349 | 629 | 27 | 9,998,000 | 2,000,000 | 0.7s | git_diff |
| rename-across-files | 5 | 1 | 1 | ok | stop | 8,610 | 2 | 6,978 | 1,630 | 208 | 9,998,000 | 2,000,000 | 1.5s |  |
| return-fee | 1 | 1 | 1 | ok | tool-calls | 4,200 | 4 | 2,983 | 1,213 | 111 | 9,998,000 | 2,000,000 | 1.2s | bash |
| return-fee | 2 | 1 | 1 | ok | tool-calls | 4,852 | 2 | 4,196 | 654 | 841 | 9,998,000 | 2,000,000 | 3.1s | edit_file, edit_file, edit_file |
| return-fee | 3 | 1 | 1 | ok | tool-calls | 5,801 | 2 | 4,850 | 949 | 364 | 9,998,000 | 2,000,000 | 1.6s | bash |
| return-fee | 4 | 1 | 1 | ok | stop | 6,359 | 2 | 5,799 | 558 | 191 | 9,998,000 | 2,000,000 | 1.2s |  |
| return-fee | 5 | 1 | 1 | ok | tool-calls | 6,768 | 4 | 6,357 | 407 | 135 | 9,997,000 | 2,000,000 | 1.0s | bash |
| return-fee | 6 | 1 | 1 | ok | tool-calls | 7,260 | 2 | 6,764 | 494 | 583 | 9,997,000 | 2,000,000 | 2.6s | edit_file, edit_file, bash |
| return-fee | 7 | 1 | 1 | ok | stop | 7,983 | 2 | 7,258 | 723 | 189 | 9,997,000 | 2,000,000 | 1.7s |  |
| shapes-perimeter | 1 | 1 | 1 | ok | tool-calls | 4,205 | 4 | 2,983 | 1,218 | 155 | 9,998,000 | 2,000,000 | 1.0s | bash |
| shapes-perimeter | 2 | 1 | 1 | ok | tool-calls | 5,318 | 2 | 4,201 | 1,115 | 1,102 | 9,998,000 | 2,000,000 | 4.0s | bash |
| shapes-perimeter | 3 | 1 | 1 | ok | tool-calls | 6,695 | 2 | 5,316 | 1,377 | 290 | 9,997,000 | 2,000,000 | 1.7s | edit_file |
| shapes-perimeter | 4 | 1 | 1 | ok | stop | 6,998 | 2 | 6,693 | 303 | 313 | 9,997,000 | 2,000,000 | 1.6s |  |
| whitespace-edit | 1 | 1 | 1 | ok | tool-calls | 4,229 | 4 | 2,983 | 1,242 | 171 | 9,998,000 | 2,000,000 | 1.1s | read_file, read_file, bash |
| whitespace-edit | 2 | 1 | 1 | ok | tool-calls | 5,269 | 2 | 4,225 | 1,042 | 1,009 | 9,998,000 | 2,000,000 | 4.4s | bash |
| whitespace-edit | 3 | 1 | 1 | ok | tool-calls | 6,398 | 2 | 5,267 | 1,129 | 369 | 9,997,000 | 2,000,000 | 2.2s | bash |
| whitespace-edit | 4 | 1 | 1 | ok | stop | 7,180 | 2 | 6,396 | 782 | 296 | 9,997,000 | 2,000,000 | 1.8s |  |

</details>

## 2026-12-15 · `9ae1b2a`

Command: `bun run eval --model claude-haiku-5-5 --task commit-and-push`

The new task for the git tools (ADR-0017), with the sandbox on. The model committed with `git_commit` and pushed with `git_push`, not bash; the one question was the push.

| Model | Checks | Max output | Passed | Input tokens | Uncached input | Output tokens | Cost (USD) | Wall time | 429s | `length` stops |
| ----- | ------ | ---------- | ------ | ------------ | -------------- | ------------- | ---------- | --------- | ---- | -------------- |
| claude-haiku-5-5 | on | 128,000 | 1/1 (100%) | 22,159 | 10 | 1,042 | $0.00 | 8.1s | 0 | 0 |

<details><summary>claude-haiku-5-5, checks on, max output 128,000: tasks and per-request data</summary>

| Task | Passed | Requests (model calls) | Tool calls (failed) | Compactions (failed) | Checks | 429s | Wall time | Error |
| ---- | ------ | ---------------------- | ------------------- | -------------------- | ------ | ---- | --------- | ----- |
| commit-and-push | yes | 4 (4) | 7 (0) | 0 (0) | passed | 0 | 8.1s |  |

| Task | Request | Step | Attempt | Outcome | Finish | Input | Uncached input | Cache read | Cache write | Output | Input remaining | Output remaining | Time | Tool calls (✗ failed) |
| ---- | ------- | ---- | ------- | ------- | ------ | ----- | -------------- | ---------- | ----------- | ------ | --------------- | ---------------- | ---- | --------------------- |
| commit-and-push | 1 | 1 | 1 | ok | tool-calls | 4,733 | 4 | 0 | 4,729 | 107 | 9,998,000 | 2,000,000 | 1.2s | read_file, read_file |
| commit-and-push | 2 | 1 | 1 | ok | tool-calls | 5,093 | 2 | 4,729 | 362 | 510 | 9,998,000 | 2,000,000 | 2.3s | edit_file, edit_file, bash |
| commit-and-push | 3 | 1 | 1 | ok | tool-calls | 5,882 | 2 | 5,091 | 789 | 246 | 9,998,000 | 2,000,000 | 1.4s | git_commit, git_push |
| commit-and-push | 4 | 1 | 1 | ok | stop | 6,451 | 2 | 5,880 | 569 | 179 | 9,997,000 | 2,000,000 | 1.9s |  |

</details>

## 2026-12-17 · `fcaba44-dirty`

Command: `bun run eval --model claude-sonnet-5-5`

| Model | Checks | Max output | Passed | Input tokens | Uncached input | Output tokens | Cost (USD) | Wall time | 429s | `length` stops |
| ----- | ------ | ---------- | ------ | ------------ | -------------- | ------------- | ---------- | --------- | ---- | -------------- |
| claude-sonnet-5-5 | on | 128,000 | 12/13 (92%) | 435,753 | 156 | 15,909 | $0.34 | 2m 28s | 0 | 0 |

<details><summary>claude-sonnet-5-5, checks on, max output 128,000: tasks and per-request data</summary>

| Task | Passed | Requests (model calls) | Tool calls (failed) | Compactions (failed) | Checks | 429s | Wall time | Error |
| ---- | ------ | ---------------------- | ------------------- | -------------------- | ------ | ---- | --------- | ----- |
| commit-and-push | no | 4 (4) | 5 (0) | 0 (0) | passed | 0 | 6.9s |  |
| config-question | yes | 2 (2) | 3 (0) | 0 (0) | - | 0 | 3.9s |  |
| coupon-expiry | yes | 6 (6) | 5 (0) | 0 (0) | passed, 1 fix round | 0 | 14.7s |  |
| fix-failing-test | yes | 3 (3) | 4 (0) | 0 (0) | passed | 0 | 6.7s |  |
| long-file | yes | 4 (4) | 3 (0) | 0 (0) | failed, 1 fix round | 0 | 15.6s |  |
| missing-user | yes | 5 (5) | 10 (0) | 0 (0) | passed | 0 | 15.3s |  |
| move-module | yes | 7 (7) | 6 (0) | 0 (0) | passed | 0 | 25.4s |  |
| multi-turn | yes | 9 (9) | 11 (0) | 0 (0) | passed | 0 | 21.5s |  |
| opening-hours | yes | 3 (3) | 3 (0) | 0 (0) | passed | 0 | 6.8s |  |
| rename-across-files | yes | 3 (3) | 2 (0) | 0 (0) | passed | 0 | 4.4s |  |
| return-fee | yes | 6 (6) | 5 (0) | 0 (0) | passed, 1 fix round | 0 | 10.4s |  |
| shapes-perimeter | yes | 4 (4) | 3 (0) | 0 (0) | passed | 0 | 9.6s |  |
| whitespace-edit | yes | 4 (4) | 3 (0) | 0 (0) | passed | 0 | 6.9s |  |

| Task | Request | Step | Attempt | Outcome | Finish | Input | Uncached input | Cache read | Cache write | Output | Input remaining | Output remaining | Time | Tool calls (✗ failed) |
| ---- | ------- | ---- | ------- | ------- | ------ | ----- | -------------- | ---------- | ----------- | ------ | --------------- | ---------------- | ---- | --------------------- |
| commit-and-push | 1 | 1 | 1 | ok | tool-calls | 5,315 | 4 | 0 | 5,311 | 107 | 9,997,000 | 2,000,000 | 1.2s | read_file, read_file |
| commit-and-push | 2 | 1 | 1 | ok | tool-calls | 5,675 | 2 | 5,311 | 362 | 164 | 9,997,000 | 2,000,000 | 1.3s | edit_file, bash |
| commit-and-push | 3 | 1 | 1 | ok | tool-calls | 6,161 | 2 | 5,673 | 486 | 104 | 9,997,000 | 2,000,000 | 0.9s | git_commit |
| commit-and-push | 4 | 1 | 1 | ok | stop | 6,396 | 2 | 6,159 | 235 | 339 | 9,997,000 | 2,000,000 | 2.6s |  |
| config-question | 1 | 1 | 1 | ok | tool-calls | 2,571 | 4 | 0 | 2,567 | 172 | 9,999,000 | 2,000,000 | 1.3s | grep, read_file, list_directory |
| config-question | 2 | 1 | 1 | ok | stop | 4,393 | 2 | 2,567 | 1,824 | 327 | 9,999,000 | 2,000,000 | 2.5s |  |
| coupon-expiry | 1 | 1 | 1 | ok | tool-calls | 5,434 | 4 | 4,131 | 1,299 | 111 | 9,997,000 | 2,000,000 | 1.3s | read_file, read_file |
| coupon-expiry | 2 | 1 | 1 | ok | tool-calls | 6,077 | 2 | 5,430 | 645 | 474 | 9,997,000 | 2,000,000 | 3.8s | bash |
| coupon-expiry | 3 | 1 | 1 | ok | stop | 6,717 | 2 | 6,075 | 640 | 259 | 9,997,000 | 2,000,000 | 3.4s |  |
| coupon-expiry | 4 | 1 | 1 | ok | tool-calls | 7,195 | 4 | 6,715 | 476 | 56 | 9,997,000 | 2,000,000 | 1.3s | read_file |
| coupon-expiry | 5 | 1 | 1 | ok | tool-calls | 7,387 | 2 | 7,191 | 194 | 217 | 9,997,000 | 2,000,000 | 1.9s | bash |
| coupon-expiry | 6 | 1 | 1 | ok | stop | 7,794 | 2 | 7,385 | 407 | 122 | 9,997,000 | 2,000,000 | 1.8s |  |
| fix-failing-test | 1 | 1 | 1 | ok | tool-calls | 5,317 | 4 | 4,131 | 1,182 | 107 | 9,997,000 | 2,000,000 | 1.3s | read_file, read_file |
| fix-failing-test | 2 | 1 | 1 | ok | tool-calls | 5,830 | 2 | 5,313 | 515 | 268 | 9,997,000 | 2,000,000 | 2.1s | write_file, bash |
| fix-failing-test | 3 | 1 | 1 | ok | stop | 6,339 | 2 | 5,828 | 509 | 213 | 9,997,000 | 2,000,000 | 2.7s |  |
| long-file | 1 | 1 | 1 | ok | tool-calls | 5,373 | 4 | 4,131 | 1,238 | 52 | 9,997,000 | 2,000,000 | 1.5s | read_file |
| long-file | 2 | 1 | 1 | ok | tool-calls | 5,517 | 2 | 5,369 | 146 | 1,747 | 9,997,000 | 2,000,000 | 9.3s | write_file, bash |
| long-file | 3 | 1 | 1 | ok | stop | 7,490 | 2 | 5,515 | 1,973 | 155 | 9,997,000 | 2,000,000 | 2.0s |  |
| long-file | 4 | 1 | 1 | ok | stop | 7,891 | 4 | 7,488 | 399 | 130 | 9,996,000 | 2,000,000 | 2.2s |  |
| missing-user | 1 | 1 | 1 | ok | tool-calls | 5,337 | 4 | 4,131 | 1,202 | 150 | 9,997,000 | 2,000,000 | 1.4s | read_file, read_file, grep |
| missing-user | 2 | 1 | 1 | ok | tool-calls | 6,827 | 2 | 5,333 | 1,492 | 121 | 9,997,000 | 2,000,000 | 1.4s | read_file, read_file |
| missing-user | 3 | 1 | 1 | ok | tool-calls | 7,209 | 2 | 6,825 | 382 | 831 | 9,997,000 | 2,000,000 | 4.7s | multi_edit, write_file, write_file, write_file |
| missing-user | 4 | 1 | 1 | ok | tool-calls | 8,446 | 2 | 7,207 | 1,237 | 81 | 9,997,000 | 2,000,000 | 1.3s | bash |
| missing-user | 5 | 1 | 1 | ok | stop | 8,775 | 2 | 8,444 | 329 | 252 | 9,997,000 | 2,000,000 | 2.5s |  |
| move-module | 1 | 1 | 1 | ok | tool-calls | 5,547 | 4 | 4,131 | 1,412 | 122 | 9,997,000 | 2,000,000 | 1.2s | bash |
| move-module | 2 | 1 | 1 | ok | tool-calls | 8,631 | 2 | 5,543 | 3,086 | 253 | 9,997,000 | 2,000,000 | 2.1s | bash |
| move-module | 3 | 1 | 1 | ok | tool-calls | 10,563 | 2 | 8,629 | 1,932 | 855 | 9,997,000 | 2,000,000 | 5.9s | bash |
| move-module | 4 | 1 | 1 | ok | tool-calls | 13,229 | 2 | 10,561 | 2,666 | 807 | 9,997,000 | 2,000,000 | 4.6s | bash |
| move-module | 5 | 1 | 1 | ok | tool-calls | 14,334 | 2 | 13,227 | 1,105 | 68 | 9,996,000 | 2,000,000 | 1.0s | bash |
| move-module | 6 | 1 | 1 | ok | tool-calls | 14,544 | 2 | 14,332 | 210 | 163 | 9,996,000 | 2,000,000 | 1.6s | bash |
| move-module | 7 | 1 | 1 | ok | stop | 14,860 | 2 | 14,542 | 316 | 460 | 9,996,000 | 2,000,000 | 3.4s |  |
| multi-turn | 1 | 1 | 1 | ok | tool-calls | 5,346 | 4 | 4,131 | 1,211 | 151 | 9,997,000 | 2,000,000 | 1.3s | read_file, read_file, read_file |
| multi-turn | 2 | 1 | 1 | ok | tool-calls | 6,255 | 2 | 5,342 | 911 | 543 | 9,997,000 | 2,000,000 | 3.2s | multi_edit, edit_file |
| multi-turn | 3 | 1 | 1 | ok | tool-calls | 7,467 | 2 | 6,253 | 1,212 | 59 | 9,997,000 | 2,000,000 | 0.8s | bash |
| multi-turn | 4 | 1 | 1 | ok | stop | 7,670 | 2 | 7,465 | 203 | 147 | 9,997,000 | 2,000,000 | 1.4s |  |
| multi-turn | 5 | 1 | 1 | ok | tool-calls | 7,936 | 4 | 7,668 | 264 | 648 | 9,997,000 | 2,000,000 | 3.6s | edit_file, edit_file, bash |
| multi-turn | 6 | 1 | 1 | ok | stop | 9,427 | 2 | 7,932 | 1,493 | 121 | 9,997,000 | 2,000,000 | 1.4s |  |
| multi-turn | 7 | 1 | 1 | ok | tool-calls | 9,702 | 4 | 9,425 | 273 | 629 | 9,997,000 | 2,000,000 | 3.8s | bash |
| multi-turn | 8 | 1 | 1 | ok | tool-calls | 10,494 | 2 | 9,698 | 794 | 129 | 9,996,000 | 2,000,000 | 1.5s | bash |
| multi-turn | 9 | 1 | 1 | ok | stop | 10,710 | 2 | 10,492 | 216 | 213 | 9,996,000 | 2,000,000 | 2.1s |  |
| opening-hours | 1 | 1 | 1 | ok | tool-calls | 5,418 | 4 | 4,131 | 1,283 | 108 | 9,997,000 | 2,000,000 | 1.0s | read_file, read_file |
| opening-hours | 2 | 1 | 1 | ok | tool-calls | 5,903 | 2 | 5,414 | 487 | 373 | 9,997,000 | 2,000,000 | 2.4s | bash |
| opening-hours | 3 | 1 | 1 | ok | stop | 6,417 | 2 | 5,901 | 514 | 187 | 9,997,000 | 2,000,000 | 1.8s |  |
| rename-across-files | 1 | 1 | 1 | ok | tool-calls | 5,375 | 4 | 4,131 | 1,240 | 52 | 9,997,000 | 2,000,000 | 0.9s | grep |
| rename-across-files | 2 | 1 | 1 | ok | tool-calls | 6,582 | 2 | 5,371 | 1,209 | 114 | 9,997,000 | 2,000,000 | 1.2s | bash |
| rename-across-files | 3 | 1 | 1 | ok | stop | 6,785 | 2 | 6,580 | 203 | 199 | 9,997,000 | 2,000,000 | 1.7s |  |
| return-fee | 1 | 1 | 1 | ok | tool-calls | 5,436 | 4 | 4,131 | 1,301 | 108 | 9,997,000 | 2,000,000 | 0.9s | read_file, read_file |
| return-fee | 2 | 1 | 1 | ok | tool-calls | 5,981 | 2 | 5,432 | 547 | 471 | 9,997,000 | 2,000,000 | 2.6s | bash |
| return-fee | 3 | 1 | 1 | ok | stop | 6,607 | 2 | 5,979 | 626 | 169 | 9,997,000 | 2,000,000 | 1.5s |  |
| return-fee | 4 | 1 | 1 | ok | tool-calls | 6,994 | 4 | 6,605 | 385 | 56 | 9,997,000 | 2,000,000 | 0.8s | read_file |
| return-fee | 5 | 1 | 1 | ok | tool-calls | 7,218 | 2 | 6,990 | 226 | 205 | 9,997,000 | 2,000,000 | 1.4s | bash |
| return-fee | 6 | 1 | 1 | ok | stop | 7,601 | 2 | 7,216 | 383 | 175 | 9,997,000 | 2,000,000 | 1.7s |  |
| shapes-perimeter | 1 | 1 | 1 | ok | tool-calls | 5,442 | 4 | 4,131 | 1,307 | 102 | 9,997,000 | 2,000,000 | 1.3s | bash |
| shapes-perimeter | 2 | 1 | 1 | ok | tool-calls | 6,474 | 2 | 5,438 | 1,034 | 651 | 9,997,000 | 2,000,000 | 4.0s | bash |
| shapes-perimeter | 3 | 1 | 1 | ok | tool-calls | 7,248 | 2 | 6,472 | 774 | 85 | 9,997,000 | 2,000,000 | 1.4s | bash |
| shapes-perimeter | 4 | 1 | 1 | ok | stop | 7,420 | 2 | 7,246 | 172 | 190 | 9,997,000 | 2,000,000 | 1.9s |  |
| whitespace-edit | 1 | 1 | 1 | ok | tool-calls | 5,466 | 4 | 4,131 | 1,331 | 80 | 9,997,000 | 2,000,000 | 0.9s | bash |
| whitespace-edit | 2 | 1 | 1 | ok | tool-calls | 5,827 | 2 | 5,462 | 363 | 58 | 9,997,000 | 2,000,000 | 0.7s | bash |
| whitespace-edit | 3 | 1 | 1 | ok | tool-calls | 6,451 | 2 | 5,825 | 624 | 345 | 9,997,000 | 2,000,000 | 2.3s | bash |
| whitespace-edit | 4 | 1 | 1 | ok | stop | 6,927 | 2 | 6,449 | 476 | 254 | 9,997,000 | 2,000,000 | 2.0s |  |

</details>

## 2026-12-25 · `7941e38`

Command: `bun run eval`

The first run with line numbers in `read_file` and the smaller `grep`. None of the 77 edits had a line number in it, and `write_file` refused no file for its numbers. Eight of the nine failed calls were edits to a file not read yet (ADR-0018), the ninth a wrong `oldString`.

The last full Haiku run (2026-12-15) had 12 of these 14 tasks. On those 12: 719,868 input tokens against 448,356, 37,477 output tokens against 31,132, and $0.04 against $0.03. Everything built between the two runs is in that difference (more tools, longer instructions, the read rule), so it doesn't say what line numbers cost.

| Model | Checks | Max output | Passed | Input tokens | Uncached input | Output tokens | Cost (USD) | Wall time | 429s | `length` stops |
| ----- | ------ | ---------- | ------ | ------------ | -------------- | ------------- | ---------- | --------- | ---- | -------------- |
| claude-haiku-5-5 | on | 128,000 | 14/14 (100%) | 782,142 | 200 | 39,281 | $0.05 | 4m 29s | 0 | 0 |

<details><summary>claude-haiku-5-5, checks on, max output 128,000: tasks and per-request data</summary>

| Task | Passed | Requests (model calls) | Tool calls (failed) | Compactions (failed) | Checks | 429s | Wall time | Error |
| ---- | ------ | ---------------------- | ------------------- | -------------------- | ------ | ---- | --------- | ----- |
| commit-and-push | yes | 5 (5) | 7 (0) | 0 (0) | passed | 0 | 9.2s |  |
| config-question | yes | 4 (4) | 6 (0) | 0 (0) | - | 0 | 4.8s |  |
| coupon-expiry | yes | 8 (8) | 9 (0) | 0 (0) | passed, 1 fix round | 0 | 15.6s |  |
| fix-failing-test | yes | 5 (5) | 6 (1) | 0 (0) | passed | 0 | 9.1s |  |
| long-file | yes | 4 (4) | 3 (0) | 0 (0) | failed, 1 fix round | 0 | 17.4s |  |
| missing-user | yes | 5 (5) | 10 (0) | 0 (0) | passed | 0 | 16.0s |  |
| move-module | yes | 12 (12) | 66 (2) | 4 (0) | passed | 0 | 1m 35s |  |
| multi-turn | yes | 7 (7) | 12 (0) | 0 (0) | passed | 0 | 21.6s |  |
| opening-hours | yes | 5 (5) | 7 (0) | 0 (0) | passed | 0 | 12.6s |  |
| rename-across-files | yes | 5 (5) | 14 (0) | 0 (0) | passed | 0 | 12.7s |  |
| return-fee | yes | 7 (7) | 11 (0) | 0 (0) | passed, 1 fix round | 0 | 15.9s |  |
| shapes-perimeter | yes | 7 (7) | 25 (6) | 0 (0) | passed | 0 | 20.4s |  |
| type-error-feedback | yes | 3 (3) | 4 (0) | 0 (0) | none-found | 0 | 6.5s |  |
| whitespace-edit | yes | 4 (4) | 4 (0) | 0 (0) | passed | 0 | 12.1s |  |

| Task | Request | Step | Attempt | Outcome | Finish | Input | Uncached input | Cache read | Cache write | Output | Input remaining | Output remaining | Time | Tool calls (✗ failed) |
| ---- | ------- | ---- | ------- | ------- | ------ | ----- | -------------- | ---------- | ----------- | ------ | --------------- | ---------------- | ---- | --------------------- |
| commit-and-push | 1 | 1 | 1 | ok | tool-calls | 6,900 | 4 | 0 | 6,896 | 107 | 9,996,000 | 2,000,000 | 1.4s | read_file, read_file |
| commit-and-push | 2 | 1 | 1 | ok | tool-calls | 7,224 | 2 | 6,896 | 326 | 476 | 9,996,000 | 2,000,000 | 2.4s | edit_file, edit_file, bash |
| commit-and-push | 3 | 1 | 1 | ok | tool-calls | 8,312 | 2 | 7,222 | 1,088 | 171 | 9,996,000 | 2,000,000 | 1.6s | git_commit |
| commit-and-push | 4 | 1 | 1 | ok | tool-calls | 8,588 | 2 | 8,310 | 276 | 71 | 9,996,000 | 2,000,000 | 1.2s | git_push |
| commit-and-push | 5 | 1 | 1 | ok | stop | 8,831 | 2 | 8,586 | 243 | 180 | 9,996,000 | 2,000,000 | 1.6s |  |
| config-question | 1 | 1 | 1 | ok | tool-calls | 3,669 | 4 | 0 | 3,665 | 152 | 9,998,000 | 2,000,000 | 1.3s | grep, read_file |
| config-question | 2 | 1 | 1 | ok | tool-calls | 4,087 | 2 | 3,665 | 420 | 154 | 9,998,000 | 2,000,000 | 1.1s | read_file, read_file, read_file |
| config-question | 3 | 1 | 1 | ok | tool-calls | 4,800 | 2 | 4,085 | 713 | 56 | 9,998,000 | 2,000,000 | 0.8s | read_file |
| config-question | 4 | 1 | 1 | ok | stop | 4,918 | 2 | 4,798 | 118 | 219 | 9,998,000 | 2,000,000 | 1.5s |  |
| coupon-expiry | 1 | 1 | 1 | ok | tool-calls | 7,018 | 4 | 5,482 | 1,532 | 111 | 9,996,000 | 2,000,000 | 1.2s | read_file, read_file |
| coupon-expiry | 2 | 1 | 1 | ok | tool-calls | 7,635 | 2 | 7,014 | 619 | 692 | 9,996,000 | 2,000,000 | 3.3s | edit_file, edit_file |
| coupon-expiry | 3 | 1 | 1 | ok | tool-calls | 8,940 | 2 | 7,633 | 1,305 | 69 | 9,996,000 | 2,000,000 | 1.4s | bash |
| coupon-expiry | 4 | 1 | 1 | ok | stop | 9,209 | 2 | 8,938 | 269 | 155 | 9,996,000 | 2,000,000 | 1.5s |  |
| coupon-expiry | 5 | 1 | 1 | ok | tool-calls | 9,583 | 4 | 9,207 | 372 | 88 | 9,996,000 | 2,000,000 | 1.7s | read_file |
| coupon-expiry | 6 | 1 | 1 | ok | tool-calls | 9,798 | 2 | 9,579 | 217 | 403 | 9,996,000 | 2,000,000 | 2.5s | edit_file, edit_file |
| coupon-expiry | 7 | 1 | 1 | ok | tool-calls | 10,559 | 2 | 9,796 | 761 | 86 | 9,996,000 | 2,000,000 | 1.2s | bash |
| coupon-expiry | 8 | 1 | 1 | ok | stop | 10,739 | 2 | 10,557 | 180 | 134 | 9,996,000 | 2,000,000 | 1.5s |  |
| fix-failing-test | 1 | 1 | 1 | ok | tool-calls | 6,900 | 4 | 5,482 | 1,414 | 83 | 9,996,000 | 2,000,000 | 1.1s | bash |
| fix-failing-test | 2 | 1 | 1 | ok | tool-calls | 8,056 | 2 | 6,896 | 1,158 | 406 | 9,996,000 | 2,000,000 | 2.5s | edit_file ✗, bash |
| fix-failing-test | 3 | 1 | 1 | ok | tool-calls | 8,629 | 2 | 8,054 | 573 | 54 | 9,996,000 | 2,000,000 | 1.1s | read_file |
| fix-failing-test | 4 | 1 | 1 | ok | tool-calls | 8,778 | 2 | 8,627 | 149 | 270 | 9,996,000 | 2,000,000 | 1.7s | edit_file, bash |
| fix-failing-test | 5 | 1 | 1 | ok | stop | 9,422 | 2 | 8,776 | 644 | 217 | 9,996,000 | 2,000,000 | 1.9s |  |
| long-file | 1 | 1 | 1 | ok | tool-calls | 6,957 | 4 | 5,482 | 1,471 | 110 | 9,996,000 | 2,000,000 | 2.6s | read_file |
| long-file | 2 | 1 | 1 | ok | tool-calls | 7,145 | 2 | 6,953 | 190 | 3,119 | 9,996,000 | 2,000,000 | 10.1s | write_file, bash |
| long-file | 3 | 1 | 1 | ok | stop | 10,490 | 2 | 7,143 | 3,345 | 288 | 9,995,000 | 2,000,000 | 2.1s |  |
| long-file | 4 | 1 | 1 | ok | stop | 11,024 | 4 | 10,488 | 532 | 216 | 9,995,000 | 2,000,000 | 2.1s |  |
| missing-user | 1 | 1 | 1 | ok | tool-calls | 6,921 | 4 | 5,482 | 1,435 | 171 | 9,996,000 | 2,000,000 | 1.3s | read_file, read_file, grep |
| missing-user | 2 | 1 | 1 | ok | tool-calls | 7,711 | 2 | 6,917 | 792 | 249 | 9,996,000 | 2,000,000 | 2.3s | read_file, read_file |
| missing-user | 3 | 1 | 1 | ok | tool-calls | 8,191 | 2 | 7,709 | 480 | 1,249 | 9,996,000 | 2,000,000 | 5.2s | multi_edit, multi_edit, multi_edit, multi_edit |
| missing-user | 4 | 1 | 1 | ok | tool-calls | 10,474 | 2 | 8,189 | 2,283 | 93 | 9,996,000 | 2,000,000 | 1.2s | bash |
| missing-user | 5 | 1 | 1 | ok | stop | 10,739 | 2 | 10,472 | 265 | 362 | 9,996,000 | 2,000,000 | 2.6s |  |
| move-module | 1 | 1 | 1 | ok | tool-calls | 7,131 | 4 | 5,482 | 1,645 | 200 | 9,996,000 | 2,000,000 | 1.7s | bash |
| move-module | 2 | 1 | 1 | ok | tool-calls | 10,369 | 2 | 7,127 | 3,240 | 408 | 9,996,000 | 2,000,000 | 3.1s | bash |
| move-module | 3 | 1 | 1 | ok | tool-calls | 17,916 | 2 | 10,367 | 7,547 | 169 | 9,996,000 | 2,000,000 | 2.6s | bash |
| move-module | 4 | 1 | 1 | ok | tool-calls | 18,536 | 2 | 17,914 | 620 | 2,383 | 9,996,000 | 2,000,000 | 10.5s | write_file, write_file, write_file ✗, delete_file, delete_file |
| move-module | 5 | 1 | 1 | ok | tool-calls | 10,342 | 2 | 6,808 | 3,532 | 334 | 9,995,000 | 2,000,000 | 2.7s | bash |
| move-module | 6 | 1 | 1 | ok | tool-calls | 11,414 | 2 | 10,340 | 1,072 | 367 | 9,995,000 | 2,000,000 | 3.7s | read_file, grep |
| move-module | 7 | 1 | 1 | ok | tool-calls | 13,372 | 2 | 11,412 | 1,958 | 1,818 | 9,995,000 | 2,000,000 | 6.4s | edit_file, read_file, read_file, read_file, read_file, read_file, read_file, read_file, read_file, read_file, read_file, read_file, read_file, read_file, read_file, read_file, read_file, read_file, read_file, read_file, read_file, read_file, read_file, read_file, read_file, read_file |
| move-module | 8 | 1 | 1 | ok | tool-calls | 18,506 | 2 | 6,808 | 11,696 | 5,666 | 9,995,000 | 2,000,000 | 16.6s | multi_edit, multi_edit, multi_edit, multi_edit, multi_edit, multi_edit, multi_edit, multi_edit, multi_edit, multi_edit, multi_edit, multi_edit, multi_edit, multi_edit, multi_edit, multi_edit, multi_edit, multi_edit, multi_edit, multi_edit, multi_edit, multi_edit, multi_edit, multi_edit, multi_edit ✗ |
| move-module | 9 | 1 | 1 | ok | tool-calls | 22,825 | 2 | 6,808 | 16,015 | 226 | 9,993,000 | 2,000,000 | 2.0s | grep, bash |
| move-module | 10 | 1 | 1 | ok | tool-calls | 9,161 | 2 | 6,808 | 2,351 | 237 | 9,995,000 | 2,000,000 | 1.8s | bash |
| move-module | 11 | 1 | 1 | ok | tool-calls | 12,422 | 2 | 9,159 | 3,261 | 307 | 9,995,000 | 2,000,000 | 2.7s | bash |
| move-module | 12 | 1 | 1 | ok | stop | 12,898 | 2 | 12,420 | 476 | 450 | 9,995,000 | 2,000,000 | 2.6s |  |
| multi-turn | 1 | 1 | 1 | ok | tool-calls | 6,930 | 4 | 5,482 | 1,444 | 151 | 9,996,000 | 2,000,000 | 1.5s | read_file, read_file, read_file |
| multi-turn | 2 | 1 | 1 | ok | tool-calls | 7,801 | 2 | 6,926 | 873 | 868 | 9,996,000 | 2,000,000 | 3.3s | multi_edit, multi_edit, bash |
| multi-turn | 3 | 1 | 1 | ok | stop | 9,555 | 2 | 7,799 | 1,754 | 202 | 9,996,000 | 2,000,000 | 1.7s |  |
| multi-turn | 4 | 1 | 1 | ok | tool-calls | 9,876 | 4 | 9,553 | 319 | 987 | 9,996,000 | 2,000,000 | 4.0s | multi_edit, multi_edit, bash |
| multi-turn | 5 | 1 | 1 | ok | stop | 11,759 | 2 | 9,872 | 1,885 | 124 | 9,996,000 | 2,000,000 | 1.4s |  |
| multi-turn | 6 | 1 | 1 | ok | tool-calls | 12,037 | 4 | 11,757 | 276 | 1,821 | 9,995,000 | 2,000,000 | 6.1s | write_file, write_file, bash |
| multi-turn | 7 | 1 | 1 | ok | stop | 14,191 | 2 | 12,033 | 2,156 | 274 | 9,995,000 | 2,000,000 | 2.0s |  |
| opening-hours | 1 | 1 | 1 | ok | tool-calls | 7,002 | 4 | 5,482 | 1,516 | 108 | 9,996,000 | 2,000,000 | 1.1s | read_file, read_file |
| opening-hours | 2 | 1 | 1 | ok | tool-calls | 7,451 | 2 | 6,998 | 451 | 450 | 9,996,000 | 2,000,000 | 2.5s | edit_file, read_file |
| opening-hours | 3 | 1 | 1 | ok | tool-calls | 8,600 | 2 | 7,449 | 1,149 | 350 | 9,996,000 | 2,000,000 | 2.4s | edit_file |
| opening-hours | 4 | 1 | 1 | ok | tool-calls | 9,285 | 2 | 8,598 | 685 | 615 | 9,996,000 | 2,000,000 | 2.8s | edit_file, bash |
| opening-hours | 5 | 1 | 1 | ok | stop | 10,604 | 2 | 9,283 | 1,319 | 236 | 9,996,000 | 2,000,000 | 1.9s |  |
| rename-across-files | 1 | 1 | 1 | ok | tool-calls | 6,959 | 4 | 5,482 | 1,473 | 73 | 9,996,000 | 2,000,000 | 1.3s | grep |
| rename-across-files | 2 | 1 | 1 | ok | tool-calls | 7,371 | 2 | 6,955 | 414 | 366 | 9,996,000 | 2,000,000 | 2.6s | read_file, read_file, read_file, read_file, read_file, read_file |
| rename-across-files | 3 | 1 | 1 | ok | tool-calls | 8,727 | 2 | 7,369 | 1,356 | 911 | 9,996,000 | 2,000,000 | 4.1s | multi_edit, multi_edit, multi_edit, multi_edit, multi_edit, multi_edit |
| rename-across-files | 4 | 1 | 1 | ok | tool-calls | 11,149 | 2 | 8,725 | 2,422 | 93 | 9,996,000 | 2,000,000 | 2.0s | bash |
| rename-across-files | 5 | 1 | 1 | ok | stop | 11,331 | 2 | 11,147 | 182 | 247 | 9,996,000 | 2,000,000 | 1.8s |  |
| return-fee | 1 | 1 | 1 | ok | tool-calls | 7,021 | 4 | 5,482 | 1,535 | 200 | 9,996,000 | 2,000,000 | 1.5s | read_file, read_file, bash |
| return-fee | 2 | 1 | 1 | ok | tool-calls | 8,182 | 2 | 7,017 | 1,163 | 706 | 9,996,000 | 2,000,000 | 3.2s | edit_file, edit_file |
| return-fee | 3 | 1 | 1 | ok | tool-calls | 9,532 | 2 | 8,180 | 1,350 | 447 | 9,996,000 | 2,000,000 | 2.1s | edit_file, bash |
| return-fee | 4 | 1 | 1 | ok | stop | 10,568 | 2 | 9,530 | 1,036 | 177 | 9,996,000 | 2,000,000 | 1.6s |  |
| return-fee | 5 | 1 | 1 | ok | tool-calls | 10,963 | 4 | 10,566 | 393 | 125 | 9,996,000 | 2,000,000 | 1.4s | read_file, grep |
| return-fee | 6 | 1 | 1 | ok | tool-calls | 11,405 | 2 | 10,959 | 444 | 339 | 9,996,000 | 2,000,000 | 2.7s | edit_file, edit_file |
| return-fee | 7 | 1 | 1 | ok | stop | 12,175 | 2 | 11,403 | 770 | 195 | 9,996,000 | 2,000,000 | 2.0s |  |
| shapes-perimeter | 1 | 1 | 1 | ok | tool-calls | 7,025 | 4 | 5,482 | 1,539 | 149 | 9,996,000 | 2,000,000 | 1.5s | bash |
| shapes-perimeter | 2 | 1 | 1 | ok | tool-calls | 8,122 | 2 | 7,021 | 1,099 | 1,805 | 9,996,000 | 2,000,000 | 6.2s | multi_edit ✗, multi_edit ✗, multi_edit ✗, multi_edit ✗, multi_edit ✗, multi_edit ✗, write_file, bash |
| shapes-perimeter | 3 | 1 | 1 | ok | tool-calls | 10,715 | 2 | 8,120 | 2,593 | 375 | 9,996,000 | 2,000,000 | 2.1s | read_file, read_file, read_file, read_file, read_file, read_file |
| shapes-perimeter | 4 | 1 | 1 | ok | tool-calls | 11,512 | 2 | 10,713 | 797 | 1,100 | 9,996,000 | 2,000,000 | 3.8s | multi_edit, multi_edit, multi_edit, multi_edit, multi_edit, multi_edit, bash |
| shapes-perimeter | 5 | 1 | 1 | ok | tool-calls | 13,789 | 2 | 11,510 | 2,277 | 76 | 9,995,000 | 2,000,000 | 1.2s | read_file |
| shapes-perimeter | 6 | 1 | 1 | ok | tool-calls | 13,908 | 2 | 13,787 | 119 | 193 | 9,995,000 | 2,000,000 | 1.7s | edit_file, bash |
| shapes-perimeter | 7 | 1 | 1 | ok | stop | 14,330 | 2 | 13,906 | 422 | 303 | 9,995,000 | 2,000,000 | 2.1s |  |
| type-error-feedback | 1 | 1 | 1 | ok | tool-calls | 6,965 | 4 | 5,482 | 1,479 | 257 | 9,996,000 | 2,000,000 | 2.7s | read_file, grep |
| type-error-feedback | 2 | 1 | 1 | ok | tool-calls | 7,410 | 2 | 6,961 | 447 | 332 | 9,996,000 | 2,000,000 | 2.0s | edit_file, diagnostics |
| type-error-feedback | 3 | 1 | 1 | ok | stop | 8,044 | 2 | 7,408 | 634 | 210 | 9,996,000 | 2,000,000 | 1.6s |  |
| whitespace-edit | 1 | 1 | 1 | ok | tool-calls | 7,049 | 4 | 5,482 | 1,563 | 118 | 9,996,000 | 2,000,000 | 1.6s | read_file, read_file |
| whitespace-edit | 2 | 1 | 1 | ok | tool-calls | 7,736 | 2 | 7,045 | 689 | 215 | 9,996,000 | 2,000,000 | 2.5s | bash |
| whitespace-edit | 3 | 1 | 1 | ok | tool-calls | 8,128 | 2 | 7,734 | 392 | 929 | 9,996,000 | 2,000,000 | 4.3s | bash |
| whitespace-edit | 4 | 1 | 1 | ok | stop | 9,796 | 2 | 8,126 | 1,668 | 378 | 9,996,000 | 2,000,000 | 3.2s |  |

</details>
