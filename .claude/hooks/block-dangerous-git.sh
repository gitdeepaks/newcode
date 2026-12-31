#!/bin/bash
# PreToolUse hook (from the git-guardrails-claude-code skill, customised):
# blocks destructive git commands for agents. Pushing a feature branch is
# allowed; force pushes and direct pushes to master/main are not.
#
# Each command of a line is judged by itself and word by word, so that neither
# a `;` after it nor an option in between hides one. Quotes are left out
# instead of understood: a command in `bash -c "…"` is found, and a message
# that quotes one is blocked too. It stops accidents, not someone who tries.
# Tests: scripts/block-dangerous-git.test.ts

COMMAND=$(jq -r '.tool_input.command // empty')

block() {
  echo "BLOCKED: '$COMMAND' $1" >&2
  exit 2
}

discards() {
  block "matches dangerous pattern '$1'. The user has prevented you from doing this."
}

# A group of short options such as -fd that holds the letter.
has_letter() {
  [[ "$1" =~ ^-[a-zA-Z]*$2 ]]
}

# judge <folder> <subcommand> <arguments…>
judge() {
  local folder=$1 subcommand=$2 word deletes="" forces="" branch
  shift 2

  if [ "$subcommand" = "push" ]; then
    # A push may name nothing and still push the branch that is checked out.
    branch=$(git -C "$folder" branch --show-current 2>/dev/null)
    if [ "$branch" = "master" ] || [ "$branch" = "main" ]; then
      block "would push from '$branch'. Push a feature branch and open a PR instead."
    fi
  fi

  for word in "$@"; do
    case "$subcommand" in
      push)
        case "$word" in
          --force* | +*) discards "git push --force" ;;
          master | main | *:master | *:main | */heads/master | */heads/main)
            discards "git push to master or main"
            ;;
        esac
        has_letter "$word" f && discards "git push -f"
        ;;
      reset)
        [ "$word" = "--hard" ] && discards "git reset --hard"
        ;;
      clean)
        { [ "$word" = "--force" ] || has_letter "$word" f; } &&
          discards "git clean -f"
        ;;
      branch)
        has_letter "$word" D && discards "git branch -D"
        { [ "$word" = "--delete" ] || has_letter "$word" d; } && deletes=yes
        { [ "$word" = "--force" ] || has_letter "$word" f; } && forces=yes
        [ -n "$deletes" ] && [ -n "$forces" ] && discards "git branch -D"
        ;;
      checkout | restore)
        case "$word" in
          . | ./ | :/ | :/. | '*') discards "git $subcommand ." ;;
        esac
        ;;
    esac
  done
}

# Finds git in the words of one command, and passes over git's own options.
judge_command() {
  local folder
  while [ $# -gt 0 ]; do
    if [ "${1##*/}" != "git" ]; then
      shift
      continue
    fi
    shift
    folder=${CLAUDE_PROJECT_DIR:-.}
    while [ $# -gt 0 ]; do
      case "$1" in
        -C)
          folder=${2:-.}
          shift
          [ $# -gt 0 ] && shift
          ;;
        -c | --git-dir | --work-tree | --namespace)
          shift
          [ $# -gt 0 ] && shift
          ;;
        -*) shift ;;
        *) break ;;
      esac
    done
    [ $# -gt 0 ] && judge "$folder" "$@"
  done
}

# One command to a line: joined where a backslash broke it, without `2>&1`,
# whose & separates nothing, and without quotes.
COMMANDS=$(
  printf '%s\n' "$COMMAND" |
    awk '{ if (sub(/\\$/, " ")) printf "%s", $0; else print }' |
    sed -E "s/[0-9]*>&[0-9-]+/ /g; s/&>+/ /g; s/[\"']//g" |
    tr ';&|()`{}' '\n'
)

# Words such as * must not become the names of files.
set -f
while IFS= read -r line; do
  # shellcheck disable=SC2086
  judge_command $line
done <<<"$COMMANDS"

exit 0
