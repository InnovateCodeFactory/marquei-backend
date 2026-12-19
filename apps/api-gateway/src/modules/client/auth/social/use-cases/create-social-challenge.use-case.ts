import { BadRequestException, Injectable } from '@nestjs/common';
import { randomBytes } from 'crypto';
import { SocialChallengeStore, SocialRateLimiter } from '../ports';
import { SocialConfigService } from '../social-config.service';
import {
  SocialChallenge,
  SocialPlatform,
  SocialProviderName,
} from '../social.types';

export const SOCIAL_CHALLENGE_TTL_SECONDS = 5 * 60;
const token = (bytes: number) => randomBytes(bytes).toString('base64url');

@Injectable()
export class CreateSocialChallengeUseCase {
  constructor(
    private readonly config: SocialConfigService,
    private readonly store: SocialChallengeStore,
    private readonly limiter: SocialRateLimiter,
  ) {}

  async execute(
    input: {
      provider: SocialProviderName;
      platform: SocialPlatform;
      redirect_uri?: string;
    },
    ctx: { ip?: string },
  ) {
    if (
      !(await this.limiter.allow(`challenge:ip:${ctx.ip ?? 'na'}`, 30, 600))
    ) {
      throw new BadRequestException(
        'Muitas tentativas. Aguarde alguns minutos.',
      );
    }
    if (!this.config.platformsFor(input.provider).includes(input.platform)) {
      throw new BadRequestException(
        'Este tipo de login não está disponível agora.',
      );
    }

    let clientId: string;
    let redirectUri: string | null = null;
    if (input.provider === 'google') {
      const target = this.config.googleTarget(input.platform);
      if (!target) throw new BadRequestException('Login indisponível.');
      if (
        !input.redirect_uri ||
        !target.redirectUris.includes(input.redirect_uri)
      ) {
        throw new BadRequestException('Endereço de retorno não permitido.');
      }
      clientId = target.clientId;
      redirectUri = input.redirect_uri;
    } else {
      const audience = this.config.appleAudience();
      if (!audience) throw new BadRequestException('Login indisponível.');
      clientId = audience;
    }

    const challenge: SocialChallenge = {
      id: token(24),
      provider: input.provider,
      platform: input.platform,
      clientId,
      redirectUri,
      nonce: token(32),
      state: token(24),
    };
    await this.store.save(challenge, SOCIAL_CHALLENGE_TTL_SECONDS);
    return {
      challenge_id: challenge.id,
      nonce: challenge.nonce,
      state: challenge.state,
      client_id: clientId,
      expires_in: SOCIAL_CHALLENGE_TTL_SECONDS,
    };
  }
}
