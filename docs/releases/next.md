<!-- Draft for the next version. Rename to <tag>.md for the release. -->

**Your agents can work as subagents: write `@reviewer` in a message.**

## Subagents from files

- **`@reviewer` in a message** has the agent give a piece of the work to your agent `reviewer`, which does it in a session of its own. The agent can also choose it by its description.
- **`use` in the file says where it works:** `main` only with you, through Tab; `subagent` only as a subagent; `all`, which is the default, both.
- **It can't change files or run commands that the agent which starts it can't.** One that only reads can always be started, except by an agent whose `tools` leave out `task`.
- **A project's file needs your yes first, as before.** The yes you already gave to an agent's file counts for this too: unless the file says `use: main`, the agent in Build or Plan is told its name and description, and may start it by itself. `/permissions` takes a yes back.

## What you may notice

- **`v0.7.4` and older can't open a session in which such a subagent ran:** they show an empty chat. `v0.8.0` opens it, and calls the subagent "unknown". Update newcode on every computer you use.
