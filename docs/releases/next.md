<!-- Draft for the next version. Rename to <tag>.md for the release. -->

**Your agents can work as subagents: write `@reviewer` in a message.**

## Subagents from files

- **`@reviewer` in a message** has the agent give a piece of the work to your agent `reviewer`, which does it in a session of its own. The agent can also choose it by its description.
- **`use` in the file says where it works:** `main` only with you, through Tab; `subagent` only as a subagent; `all`, which is the default, both.
- **It can never do more than the agent that starts it**, and a project's file needs your yes first, as before.

## What you may notice

- **Older versions can't open a session in which such a subagent ran.** `v0.8.0` shows it as "unknown subagent"; `v0.7.4` and older show an empty chat. Update newcode on every computer you use.
