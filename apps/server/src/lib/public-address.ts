const DEFAULT_PORT = 3000;

/**
 * Where a browser on another computer reaches this server, or null if it
 * doesn't know. Never taken from a request: whoever sends one writes its Host.
 * Only `bun run dev:server` says that it is development, where the browser is
 * on this computer.
 */
export function publicAddress(
  env: Readonly<Record<string, string | undefined>>,
): string | null {
  const own = webAddress(env.APP_URL);
  if (own !== null && !isLoopback(own)) {
    return own.href;
  }
  const domain = env.RAILWAY_PUBLIC_DOMAIN?.trim();
  if (domain) {
    return webAddress(`https://${domain}`)?.href ?? null;
  }
  return isDevelopment(env)
    ? (own?.href ?? `http://localhost:${env.PORT ?? DEFAULT_PORT}/`)
    : null;
}

function isDevelopment(env: Readonly<Record<string, string | undefined>>) {
  return (
    env.NODE_ENV === "development" &&
    !Object.keys(env).some((name) => name.startsWith("RAILWAY_"))
  );
}

function webAddress(text: string | undefined): URL | null {
  const address = URL.parse(text ?? "");
  return address !== null && /^https?:$/.test(address.protocol)
    ? address
    : null;
}

/** `URL` has already written every form of an address in its shortest one. */
function isLoopback({ hostname }: URL): boolean {
  return (
    /(^|\.)localhost\.?$/.test(hostname) ||
    /^(127\.|0\.0\.0\.0$)/.test(hostname) ||
    /^\[::(1|ffff:7f[0-9a-f]{2}:[0-9a-f]+)?\]$/.test(hostname)
  );
}
