<!-- Draft for the next version. Rename to <tag>.md for the release. -->

**Your own agents and slash commands, and a project's, from Markdown files. And newcode asks before the model gets a file that may hold secrets.**

## Agents from files

- **Yours:** a file `~/.config/newcode/agents/reviewer.md` with a description and a prompt becomes an agent. Press Tab to work with it, or pick it in `/agents`.
- **Your `agents` folder can't be a link to another place**, unlike `commands`. newcode says so and doesn't use its files.
- **It can only do less.** The file can name its tools, the paths it may change, the commands it may run and its model. It can't allow anything. Without a list of tools it has Plan's, so it changes nothing.
- **A project's**, in `.newcode/agents/`, is asked about at your first message to it, and again when it changes. Until you say yes, newcode sends nothing of the file. It can't pick another provider or a dearer model than yours.
- **If its file goes away**, Plan or Build takes its place and newcode says so. One that only reads never becomes Build.
- **As a subagent:** write `@reviewer` in a message, and the agent has it do a piece of the work in a session of its own. The agent can also choose it by its description. A file with `use: main` is left out, and one with `use: subagent` is only for this.
- **Older versions can't open a session in which such a subagent ran.** The version before this one shows it as "unknown subagent"; `v0.7.4` and older show an empty chat. Update newcode on every computer you use.

## Slash commands from files

- **Yours:** a file `~/.config/newcode/commands/explain.md` becomes `/explain`. It can take what you type after it (`$ARGUMENTS`) and include files (`@src/a.ts`) and what a command prints (`` !`git diff` ``). The folder can be a link, for example to your dotfiles.
- **A project's**, in `.newcode/commands/`. newcode shows you the whole file and asks before the first use, and again when it changes. Until you say yes, it sends nothing of the file.
- **The commands in a file run like the agent's:** newcode asks about the same ones, they are in the sandbox, and `/undo` covers them. Nothing you type after the name can become part of one.
- **New, changed and deleted files** are noticed within a second, without a restart.
- **Nothing is replaced:** newcode's own command comes first, then yours, then the project's. The `/` menu says why a file isn't used.
- **The agent has to ask before it changes a command or agent file.**
- **`--yolo` refuses** a project's command or agent that you haven't said yes to, and any change to such a file by the agent.

## Secret files

- **It asks first.** Before the agent reads or changes a `.env` file, a key or a certificate, the question names the file and says that its content will be sent to the model provider. Before, it was sent without a question. Templates such as `.env.example` aren't asked about.
- **Searches and diffs skip these files** and say so.
- **Commands that print one are asked about too:** `git show` or `git log -p` if git tracks such a file or ever did, and, without the sandbox, `cat .env` or `grep -r`.
- **`--yolo` refuses them.** With `--yolo` nobody can be asked, so the agent doesn't get these files, unless you wrote or saved a rule that allows it. If you rely on that today, add a rule: `{ "effect": "allow", "tool": "read_file", "match": ".env" }`.
- **A `deny` rule for `read_file`** keeps a file from every tool that shows files, and always wins.

If a secret of yours was in a file that the agent read before this version, it was sent to the model provider. Consider replacing it.

## Limits

- **Without the sandbox (on Linux, or turned off), a script can still read all of your files**, `.env` and `~/.ssh` included. newcode asks before it runs one, but not with `--yolo`.
- Files are known by their names only. A password in `config.ts`, or a copy of `.env` with another name, isn't noticed.
- **Without the sandbox, a script can change your own command files** without a question. A project's are asked about again when they change.
- An older newcode can't read a `config.json` with a rule for `read_file`, and then asks about everything.
