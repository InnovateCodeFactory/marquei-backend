export type AllowedWebOrigins = {
  origins: Set<string>;
  hosts: Set<string>;
};

/**
 * Interpreta `WEB_APP_ORIGINS` (lista separada por virgula, com ou sem esquema)
 * na mesma regra usada pelo CORS do api-gateway.
 */
export function parseAllowedWebOrigins(raw?: string | null): AllowedWebOrigins {
  const origins = new Set<string>();
  const hosts = new Set<string>();

  const entries = (raw || '')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);

  for (const entry of entries) {
    try {
      const parsed = new URL(entry);
      origins.add(parsed.origin);
      hosts.add(parsed.host);
      continue;
    } catch {}

    try {
      const parsed = new URL(`https://${entry}`);
      origins.add(parsed.origin);
      hosts.add(parsed.host);
    } catch {
      origins.add(entry);
    }
  }

  return { origins, hosts };
}

/** True se a origem esta na allowlist (origem exata ou host listado). */
export function isAllowedWebOrigin(
  origin: string | undefined | null,
  allowed: AllowedWebOrigins,
): boolean {
  if (!origin) return false;
  if (allowed.origins.has(origin)) return true;
  try {
    return allowed.hosts.has(new URL(origin).host);
  } catch {
    return false;
  }
}
