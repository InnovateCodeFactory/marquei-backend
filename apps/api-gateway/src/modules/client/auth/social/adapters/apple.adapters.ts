import {
  BadRequestException,
  Injectable,
  Logger,
  Optional,
} from '@nestjs/common';
import { createHash, createPrivateKey, sign } from 'crypto';
import { AppleIdTokenVerifier, AppleTokenRevoker } from '../ports';
import { SocialConfigService } from '../social-config.service';
import { VerifiedSocialIdentity } from '../social.types';
import {
  INVALID_PROVIDER_TOKEN,
  isStrictlyTrue,
  JwksSource,
  verifyRs256Jwt,
} from '../jwt-rs256';
import { RemoteJwks } from './remote-jwks';

const APPLE_JWKS_URL = 'https://appleid.apple.com/auth/keys';
const APPLE_ISSUER = 'https://appleid.apple.com';

/**
 * O app passa o nonce do servidor ao `expo-apple-authentication`. Conforme a
 * versão do módulo, o token traz o nonce cru ou o SHA-256 dele. Aceita as duas
 * formas; as duas só existem se vieram do desafio emitido pelo servidor.
 */
export const appleNonceCandidates = (nonce: string): string[] => {
  const h = createHash('sha256').update(nonce).digest();
  return [nonce, h.toString('hex'), h.toString('base64url')];
};

@Injectable()
export class AppleJwksIdTokenVerifier extends AppleIdTokenVerifier {
  private readonly jwks: JwksSource;

  constructor(@Optional() jwks?: JwksSource) {
    super();
    this.jwks = jwks ?? new RemoteJwks(APPLE_JWKS_URL);
  }

  async verify(input: {
    identityToken: string;
    audience: string;
    nonce: string;
    now: Date;
  }): Promise<VerifiedSocialIdentity> {
    const claims = await verifyRs256Jwt({
      token: input.identityToken,
      jwks: this.jwks,
      issuers: [APPLE_ISSUER],
      audience: input.audience,
      now: input.now,
    });
    if (
      typeof claims.nonce !== 'string' ||
      !appleNonceCandidates(input.nonce).includes(claims.nonce)
    ) {
      throw new BadRequestException(INVALID_PROVIDER_TOKEN);
    }
    return {
      provider: 'apple',
      subject: claims.sub,
      email:
        typeof claims.email === 'string'
          ? claims.email.trim().toLowerCase()
          : null,
      emailVerified: isStrictlyTrue(claims.email_verified),
      isPrivateEmail: isStrictlyTrue(claims.is_private_email),
      name: null,
    };
  }
}

@Injectable()
export class AppleHttpTokenRevoker extends AppleTokenRevoker {
  private readonly logger = new Logger(AppleHttpTokenRevoker.name);

  constructor(private readonly config: SocialConfigService) {
    super();
  }

  isConfigured(): boolean {
    const s = this.config.appleSigning();
    return Boolean(s.teamId && s.keyId && s.privateKey && s.clientId);
  }

  private clientSecret(): string {
    const { teamId, keyId, privateKey, clientId } = this.config.appleSigning();
    const now = Math.floor(Date.now() / 1000);
    const enc = (o: object) =>
      Buffer.from(JSON.stringify(o)).toString('base64url');
    const data = `${enc({ alg: 'ES256', kid: keyId })}.${enc({
      iss: teamId,
      iat: now,
      exp: now + 5 * 60,
      aud: APPLE_ISSUER,
      sub: clientId,
    })}`;
    const sig = sign('sha256', Buffer.from(data), {
      key: createPrivateKey(privateKey),
      dsaEncoding: 'ieee-p1363',
    });
    return `${data}.${sig.toString('base64url')}`;
  }

  async revokeByAuthorizationCode(input: {
    authorizationCode: string;
  }): Promise<void> {
    if (!this.isConfigured())
      throw new Error('Revogação Apple não configurada');
    const secret = this.clientSecret();
    const clientId = this.config.appleSigning().clientId;
    const post = async (path: string, params: Record<string, string>) =>
      fetch(`${APPLE_ISSUER}${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams(params),
        redirect: 'error',
        signal: AbortSignal.timeout(8000),
      });

    const tokenRes = await post('/auth/token', {
      client_id: clientId,
      client_secret: secret,
      code: input.authorizationCode,
      grant_type: 'authorization_code',
    });
    if (!tokenRes.ok) {
      this.logger.warn(
        `Apple recusou o authorization code (${tokenRes.status})`,
      );
      throw new Error('apple-token-exchange-failed');
    }
    const json = (await tokenRes.json().catch(() => null)) as {
      refresh_token?: string;
    } | null;
    if (!json?.refresh_token) throw new Error('apple-no-refresh-token');

    const revokeRes = await post('/auth/revoke', {
      client_id: clientId,
      client_secret: secret,
      token: json.refresh_token,
      token_type_hint: 'refresh_token',
    });
    if (!revokeRes.ok) {
      this.logger.warn(`Apple recusou a revogação (${revokeRes.status})`);
      throw new Error('apple-revoke-failed');
    }
  }
}
