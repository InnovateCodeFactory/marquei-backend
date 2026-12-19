import {
  BadRequestException,
  Injectable,
  Logger,
  Optional,
} from '@nestjs/common';
import { GoogleCodeExchanger, GoogleIdTokenVerifier } from '../ports';
import { SocialConfigService } from '../social-config.service';
import { VerifiedSocialIdentity } from '../social.types';
import {
  INVALID_PROVIDER_TOKEN,
  isStrictlyTrue,
  JwksSource,
  verifyRs256Jwt,
} from '../jwt-rs256';
import { RemoteJwks } from './remote-jwks';

const GOOGLE_JWKS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const GOOGLE_ISSUERS = ['https://accounts.google.com', 'accounts.google.com'];

@Injectable()
export class GoogleHttpCodeExchanger extends GoogleCodeExchanger {
  private readonly logger = new Logger(GoogleHttpCodeExchanger.name);

  constructor(private readonly config: SocialConfigService) {
    super();
  }

  async exchange(input: {
    code: string;
    codeVerifier: string;
    clientId: string;
    redirectUri: string;
  }): Promise<{ idToken: string }> {
    // o segredo vem do alvo configurado que tem esse client ID (iOS não tem)
    const secret =
      (['android', 'web', 'ios'] as const)
        .map((p) => this.config.googleTarget(p))
        .find((t) => t?.clientId === input.clientId)?.clientSecret ?? null;

    const body = new URLSearchParams({
      code: input.code,
      code_verifier: input.codeVerifier,
      client_id: input.clientId,
      redirect_uri: input.redirectUri,
      grant_type: 'authorization_code',
    });
    if (secret) body.set('client_secret', secret);

    let res: Response;
    try {
      res = await fetch(GOOGLE_TOKEN_URL, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body,
        redirect: 'error',
        signal: AbortSignal.timeout(8000),
      });
    } catch {
      this.logger.warn('Falha de rede na troca de código do Google');
      throw new BadRequestException(INVALID_PROVIDER_TOKEN);
    }
    if (!res.ok) {
      // não loga o corpo: pode ecoar parâmetros do pedido
      this.logger.warn(`Troca de código do Google recusada (${res.status})`);
      throw new BadRequestException(INVALID_PROVIDER_TOKEN);
    }
    const json = (await res.json().catch(() => null)) as {
      id_token?: string;
    } | null;
    if (!json?.id_token) throw new BadRequestException(INVALID_PROVIDER_TOKEN);
    return { idToken: json.id_token };
  }
}

@Injectable()
export class GoogleJwksIdTokenVerifier extends GoogleIdTokenVerifier {
  private readonly jwks: JwksSource;

  constructor(@Optional() jwks?: JwksSource) {
    super();
    this.jwks = jwks ?? new RemoteJwks(GOOGLE_JWKS_URL);
  }

  async verify(input: {
    idToken: string;
    clientId: string;
    nonce: string;
    now: Date;
  }): Promise<VerifiedSocialIdentity> {
    const claims = await verifyRs256Jwt({
      token: input.idToken,
      jwks: this.jwks,
      issuers: GOOGLE_ISSUERS,
      audience: input.clientId,
      now: input.now,
    });
    // azp, quando existe, é o client que pediu o token
    if (claims.azp !== undefined && claims.azp !== input.clientId) {
      throw new BadRequestException(INVALID_PROVIDER_TOKEN);
    }
    if (claims.nonce !== input.nonce) {
      throw new BadRequestException(INVALID_PROVIDER_TOKEN);
    }
    return {
      provider: 'google',
      subject: claims.sub,
      email:
        typeof claims.email === 'string'
          ? claims.email.trim().toLowerCase()
          : null,
      emailVerified: isStrictlyTrue(claims.email_verified),
      isPrivateEmail: false,
      name: typeof claims.name === 'string' ? claims.name : null,
    };
  }
}
