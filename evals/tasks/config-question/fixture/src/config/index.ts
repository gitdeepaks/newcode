import { DEFAULTS } from "./defaults";
import { readNumber, readString } from "./env";

export function loadConfig() {
  return {
    host: readString("APP_HOST", DEFAULTS.host),
    port: readNumber("APP_LISTEN_PORT", DEFAULTS.port),
    logLevel: readString("APP_LOG_LEVEL", DEFAULTS.logLevel),
  };
}
