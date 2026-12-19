import { Module } from '@nestjs/common';
import {
  AppleHttpTokenRevoker,
  AppleJwksIdTokenVerifier,
} from './adapters/apple.adapters';
import {
  GoogleHttpCodeExchanger,
  GoogleJwksIdTokenVerifier,
} from './adapters/google.adapters';
import { PrismaCustomerPhoneRepository } from './adapters/prisma-customer-phone.repository';
import { PrismaSocialAccountRepository } from './adapters/prisma-social-account.repository';
import {
  RedisSocialChallengeStore,
  RedisSocialRateLimiter,
} from './adapters/redis-social.adapters';
import {
  AppleIdTokenVerifier,
  AppleTokenRevoker,
  CustomerPhoneRepository,
  GoogleCodeExchanger,
  GoogleIdTokenVerifier,
  SocialAccountRepository,
  SocialChallengeStore,
  SocialRateLimiter,
} from './ports';
import { SocialAuthController } from './social-auth.controller';
import { SocialConfigService } from './social-config.service';
import { SocialIdentityResolver } from './social-identity-resolver.service';
import { SocialSessionService } from './social-session.service';
import { ConfirmSocialLinkUseCase } from './use-cases/confirm-social-link.use-case';
import { CreateSocialChallengeUseCase } from './use-cases/create-social-challenge.use-case';
import { GetSocialProvidersUseCase } from './use-cases/get-social-providers.use-case';
import { SocialLoginUseCase } from './use-cases/social-login.use-case';
import {
  CompleteSocialPhoneUseCase,
  RequestSocialPhoneUseCase,
} from './use-cases/social-phone.use-cases';

@Module({
  controllers: [SocialAuthController],
  providers: [
    SocialConfigService,
    SocialSessionService,
    SocialIdentityResolver,
    CreateSocialChallengeUseCase,
    GetSocialProvidersUseCase,
    SocialLoginUseCase,
    ConfirmSocialLinkUseCase,
    RequestSocialPhoneUseCase,
    CompleteSocialPhoneUseCase,
    { provide: SocialChallengeStore, useClass: RedisSocialChallengeStore },
    { provide: SocialRateLimiter, useClass: RedisSocialRateLimiter },
    {
      provide: SocialAccountRepository,
      useClass: PrismaSocialAccountRepository,
    },
    {
      provide: CustomerPhoneRepository,
      useClass: PrismaCustomerPhoneRepository,
    },
    { provide: GoogleCodeExchanger, useClass: GoogleHttpCodeExchanger },
    { provide: GoogleIdTokenVerifier, useClass: GoogleJwksIdTokenVerifier },
    { provide: AppleIdTokenVerifier, useClass: AppleJwksIdTokenVerifier },
    { provide: AppleTokenRevoker, useClass: AppleHttpTokenRevoker },
  ],
  exports: [
    SocialConfigService,
    SocialIdentityResolver,
    SocialAccountRepository,
    AppleTokenRevoker,
    SocialRateLimiter,
  ],
})
export class SocialModule {}
