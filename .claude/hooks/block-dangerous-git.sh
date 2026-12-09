#!/bin/bash
# PreToolUse hook (from the git-guardrails-claude-code skill, customised):
# blocks destructive git commands for agents. Pushing a feature branch is
# allowed; force pushes and direct pushes to master/main are not.

INPUT=$(cat)
COMMAND=$(echo "$INPUT" | jq -r '.tool_input.command // empty')

# A bare `git push` (or one naming another remote ref) pushes the current
# branch, so block any push while master/main is checked out.
if echo "$COMMAND" | grep -qE -- "git push"; then
  BRANCH=$(git -C "${CLAUDE_PROJECT_DIR:-.}" branch --show-current 2>/dev/null)
  if [ "$BRANCH" = "master" ] || [ "$BRANCH" = "main" ]; then
    echo "BLOCKED: '$COMMAND' would push from '$BRANCH'. Push a feature branch and open a PR instead." >&2
    exit 2
  fi
fi

DANGEROUS_PATTERNS=(
  "git push.*(--force|--force-with-lease|[[:space:]]-f([[:space:]]|$))"
  "git push.*[[:space:]:+](master|main)([[:space:]]|$)"
  "git reset --hard"
  "git clean -[a-zA-Z]*f"
  "git branch -D"
  "git checkout (-- )?\.([[:space:]]|$)"
  "git restore (--staged )?\.([[:space:]]|$)"
)

for pattern in "${DANGEROUS_PATTERNS[@]}"; do
  if echo "$COMMAND" | grep -qE -- "$pattern"; then
    echo "BLOCKED: '$COMMAND' matches dangerous pattern '$pattern'. The user has prevented you from doing this." >&2
    exit 2
  fi
done

exit 0
