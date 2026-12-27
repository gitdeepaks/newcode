<!-- Draft for the next version. Rename to <tag>.md for the release. -->

**newcode asks before the model gets a file that may hold secrets.**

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
- An older newcode can't read a `config.json` with a rule for `read_file`, and then asks about everything.
