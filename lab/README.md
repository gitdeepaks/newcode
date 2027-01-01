# The lab

Runs the packaged newcode in a real terminal, against a real server, and checks what the screen shows. It finds what tests of single modules can't: keys that come together, two windows, a lost connection, a login that runs out, an upgrade.

```bash
bun run lab                 # every scenario
bun run lab sign-in browser # those with one of these words in their name
bun run lab --list
bun run lab --repeat 20 prompt
bun run lab --cli ../other-checkout # the CLI of another checkout
```

It needs `tmux` and `openssl`. With Docker running, the servers use a real Postgres in a container of their own. Without it they use the in-memory one, which mixes up parallel requests, so some scenarios can fail. `LAB_POSTGRES=postgresql://postgres@127.0.0.1:5432` names a server to use instead: it gets a database for each scenario, so give it one that can be thrown away.

It isn't part of `bun run verify`: it takes longer and needs those programs.

## What is real

| Real | Stands in |
| --- | --- |
| The release, built and installed as `install.sh` lays it out | The model: `src/scripted-model.ts` |
| The terminal: `tmux`, with a server of its own | Clerk: `src/sign-in.ts`, and the token check in `src/server.ts` |
| The server's routes, sign-in check, queries and billing | Polar: the server's own fake |

Every scenario has a home folder, project, server, port and database of its own. Nothing of the user's is read or changed, and everything is deleted at the end. No model is called, so it costs nothing.

## A scenario

```ts
{
  name: "a message gets its answer",
  async run(lab) {
    await lab.model({ hi: [{ text: "Hello from the lab." }] });
    const window = await lab.newcode();
    await window.say("say hi [[hi]]");
    await window.waitFor("Hello from the lab.");
  },
}
```

- `[[hi]]` in a message picks the script `hi`: one step for each request of the turn. A message without one is echoed.
- `lab.fail({ match: "/messages", status: 500 })` makes the next request that matches fail.
- `lab.state()` has the requests, the model's calls and the charges, and `lab.sql()` asks the database.
- Wait for what the screen shows, never for a time. After Esc, wait for its effect before the next key, or the terminal takes both for Alt and that key.
- A failure's screen and requests are in `lab/results/`.

Test data is made up: no real key, address or name goes in here.
