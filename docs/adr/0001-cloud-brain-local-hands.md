# Cloud brain, local hands

The agent loop runs on the newcode server, and every Tool executes in the CLI on the user's machine. The server holds provider keys, enforces Credits and persists Sessions in Postgres; it declares tools without `execute`, so each Tool Call ends the stream and the CLI posts the result back. We chose this so provider keys never ship to clients, billing and Session history are server-authoritative, and Sessions can later follow a user across machines and be shared, while file and shell access stay local.

## Considered Options

- **Fully local agent (opencode's model)**: simplest to run and works offline, but every user needs their own provider keys, and there is no server-side billing, audit log or cross-machine Session history.
- **Remote execution in a cloud sandbox**: the server could run tools itself, but it would need a copy of the user's code and could not run the user's local toolchain.

## Consequences

- Every Step of a Turn is a separate HTTP request carrying the Session history, so context building, billing and retries must reason per Turn, not per request.
- A bring-your-own-key local mode (sprint Day 14) must reuse the same agent in-process rather than fork it.
