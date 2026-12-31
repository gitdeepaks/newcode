# Full test before v0.9.1: handoff

Written 2026-12-31. Every claim was true then: check the branches and PRs before acting on it.

## State

- newcode at `147a05a` was tested end to end. The plan, the results, 14 bugs with steps and causes, and the order of the fixes are in `docs/testing/full-test-2026-12-31.md`. Nothing was fixed.
- PR #100 isn't merged, `v0.9.1` isn't tagged or published, and Day 13 hasn't started.
- Security findings: reported privately to the owner. Ask the owner before starting on the fixes, as they may come first.

## Next

1. The first fix PRs in the report's order: the prompt (bugs 1 and 5), the installer (bug 2), opening a session (bugs 3 and 4). They are small, and each needs a test that fails today.
2. Then decide about publishing `v0.9.1`.
3. The cases marked "blocked" or "not tested" in the report, Linux first.

## Worth knowing

- Bug 1 can't be seen with a paste or with normal typing. Send the last keys and Enter in one write.
- No test reaches the sign-in code, the home screen or the session list. Bugs 4, 6, 7 and 10 were found there.
- The cause of bug 11 (memory) isn't known. Take a heap snapshot before changing anything.

## Suggested skills

`tdd` and `diagnosing-bugs` for the fixes, `opentui` for bugs 1, 4 and 11, and `security-review` before the release.
