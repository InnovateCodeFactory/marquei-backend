import { BadRequestException } from '@nestjs/common';
import { createPublicKey, verify } from 'crypto';

export interface Jwk {
  kty: string;
  kid?: string;
  n?: string;
  e?: string;
  alg?: string;
  use?: string;
}

export abstract class JwksSource {
  abstract getKey(kid: string): Promise<Jwk | null>;
}

export const INVALID_PROVIDER_TOKEN =
  'Não foi possível validar a conta do provedor';

const b64urlJson = (part: string): Record<string, any> | null => {
  try {
    const parsed = JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
};

/**
 * Valida um JWT RS256 de provedor de identidade: assinatura pelo JWKS, algoritmo
 * fixo, iss, aud, exp e sub. Nonce, azp e e-mail ficam com quem chama, porque
 * mudam por provedor. Qualquer falha vira o mesmo 400 genérico.
 */
export async function verifyRs256Jwt(input: {
  token: string;
  jwks: JwksSource;
  issuers: string[];
  audience: string;
  now: Date;
  clockToleranceSeconds?: number;
}): Promise<Record<string, any>> {
  const fail = () => new BadRequestException(INVALID_PROVIDER_TOKEN);
  const tolerance = input.clockToleranceSeconds ?? 60;

  const parts = (input.token ?? '').split('.');
  if (parts.length !== 3 || parts.some((p) => !p)) throw fail();
  const [h, p, sig] = parts;

  const header = b64urlJson(h);
  if (!header || header.alg !== 'RS256' || typeof header.kid !== 'string') {
    throw fail();
  }

  const jwk = await input.jwks.getKey(header.kid).catch(() => null);
  if (!jwk || jwk.kty !== 'RSA' || !jwk.n || !jwk.e) throw fail();

  let ok = false;
  try {
    const key = createPublicKey({ key: jwk as any, format: 'jwk' });
    ok = verify(
      'RSA-SHA256',
      Buffer.from(`${h}.${p}`),
      key,
      Buffer.from(sig, 'base64url'),
    );
  } catch {
    ok = false;
  }
  if (!ok) throw fail();

  const claims = b64urlJson(p);
  if (!claims) throw fail();

  const nowSec = Math.floor(input.now.getTime() / 1000);
  if (typeof claims.iss !== 'string' || !input.issuers.includes(claims.iss)) {
    throw fail();
  }
  const aud: unknown = claims.aud;
  const audOk = Array.isArray(aud)
    ? aud.includes(input.audience)
    : aud === input.audience;
  if (!audOk) throw fail();
  if (typeof claims.exp !== 'number' || claims.exp + tolerance < nowSec) {
    throw fail();
  }
  if (typeof claims.iat === 'number' && claims.iat - tolerance > nowSec) {
    throw fail();
  }
  if (typeof claims.sub !== 'string' || !claims.sub) throw fail();
  return claims;
}

/** true só para o booleano `true` ou a string exata "true" (Apple manda string). */
export const isStrictlyTrue = (value: unknown): boolean =>
  value === true || value === 'true';
