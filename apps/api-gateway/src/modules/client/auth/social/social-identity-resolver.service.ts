import { BadRequestException, Injectable } from '@nestjs/common';
import {
  AppleIdTokenVerifier,
  GoogleCodeExchanger,
  GoogleIdTokenVerifier,
  SocialChallengeStore,
} from './ports';
import {
  SocialChallenge,
  SocialProviderName,
  VerifiedSocialIdentity,
} from './social.types';

export interface SocialProof {
  provider: SocialProviderName;
  challengeId: string;
  state?: string;
  code?: string;
  codeVerifier?: string;
  identityToken?: string;
}

const INVALID_CHALLENGE = 'Desafio inválido ou expirado. Tente de novo.';

/**
 * Transforma a prova que o app trouxe do provedor numa identidade validada.
 * Consome o desafio (uso único) e deriva plataforma, client ID e redirect dele:
 * nada disso é aceito do cliente.
 */
@Injectable()
export class SocialIdentityResolver {
  constructor(
    private readonly challenges: SocialChallengeStore,
    private readonly googleExchanger: GoogleCodeExchanger,
    private readonly googleVerifier: GoogleIdTokenVerifier,
    private readonly appleVerifier: AppleIdTokenVerifier,
  ) {}

  async resolve(
    proof: SocialProof,
    now: Date,
  ): Promise<{ identity: VerifiedSocialIdentity; challenge: SocialChallenge }> {
    const challenge = await this.challenges.consume(proof.challengeId);
    if (!challenge || challenge.provider !== proof.provider) {
      throw new BadRequestException(INVALID_CHALLENGE);
    }

    if (proof.provider === 'google') {
      if (
        !proof.state ||
        proof.state !== challenge.state ||
        !proof.code ||
        !proof.codeVerifier ||
        !challenge.redirectUri
      ) {
        throw new BadRequestException(INVALID_CHALLENGE);
      }
      const { idToken } = await this.googleExchanger.exchange({
        code: proof.code,
        codeVerifier: proof.codeVerifier,
        clientId: challenge.clientId,
        redirectUri: challenge.redirectUri,
      });
      const identity = await this.googleVerifier.verify({
        idToken,
        clientId: challenge.clientId,
        nonce: challenge.nonce,
        now,
      });
      return { identity, challenge };
    }

    if (!proof.identityToken) throw new BadRequestException(INVALID_CHALLENGE);
    const identity = await this.appleVerifier.verify({
      identityToken: proof.identityToken,
      audience: challenge.clientId,
      nonce: challenge.nonce,
      now,
    });
    return { identity, challenge };
  }
}
