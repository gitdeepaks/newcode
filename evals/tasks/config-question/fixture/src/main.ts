import { start } from "./server";

const server = start();
console.log(`listening on ${server.hostname}:${server.port}`);
