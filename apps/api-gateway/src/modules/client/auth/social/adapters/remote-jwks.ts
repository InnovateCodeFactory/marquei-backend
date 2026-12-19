import { Jwk, JwksSource } from '../jwt-rs256';

/** JWKS remoto com cache em memória e recarga limitada quando o kid é novo. */
export class RemoteJwks extends JwksSource {
  private keys = new Map<string, Jwk>();
  private fetchedAt = 0;
  private inflight: Promise<void> | null = null;

  constructor(
    private readonly url: string,
    private readonly ttlMs = 60 * 60 * 1000,
    private readonly minRefetchMs = 60 * 1000,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {
    super();
  }

  async getKey(kid: string): Promise<Jwk | null> {
    const fresh = Date.now() - this.fetchedAt < this.ttlMs;
    if (fresh && this.keys.has(kid)) return this.keys.get(kid) ?? null;
    // kid novo ou cache velho: recarrega, no máximo uma vez por minuto
    if (Date.now() - this.fetchedAt >= this.minRefetchMs || !fresh) {
      await this.refresh();
    }
    return this.keys.get(kid) ?? null;
  }

  private refresh(): Promise<void> {
    if (!this.inflight) {
      this.inflight = (async () => {
        try {
          const res = await this.fetchImpl(this.url, {
            signal: AbortSignal.timeout(5000),
          });
          if (!res.ok) return;
          const body = (await res.json()) as { keys?: Jwk[] };
          const next = new Map<string, Jwk>();
          for (const k of body.keys ?? []) if (k.kid) next.set(k.kid, k);
          if (next.size) {
            this.keys = next;
            this.fetchedAt = Date.now();
          }
        } catch {
          // mantém o cache anterior
        } finally {
          this.inflight = null;
        }
      })();
    }
    return this.inflight;
  }
}
