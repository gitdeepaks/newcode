import { app } from "./app";

const port = Number(process.env.PORT ?? 3000);
const server = Bun.serve({
  port,
  // Bun drops a connection that is silent for 10 s by default, which cuts
  // off any turn whose model thinks longer than that before its first token.
  // Provider silence has its own limits (newcode-ai's provider-retry).
  idleTimeout: 0,
  fetch: app.fetch,
});

console.log(`Hono server listening on ${server.url}`);
