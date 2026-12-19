import { SendWelcomeMailDto } from '@app/shared/dto/messaging/mail-notifications';
import { SendMailTypeEnum, UserTypeEnum } from '@app/shared/enum';
import { MESSAGING_QUEUES } from '@app/shared/modules/rmq/constants';
import { RmqService } from '@app/shared/modules/rmq/rmq.service';
import { getFirstName, hasProhibitedTerm } from '@app/shared/utils';
import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { createHash } from 'crypto';
import { MailValidationService } from '../../../../../shared/services';
import {
  EmailAlreadyUsedError,
  IdentityAlreadyExistsError,
  SocialAccountRepository,
  SocialRateLimiter,
} from '../ports';
import {
  SocialIdentityResolver,
  SocialProof,
} from '../social-identity-resolver.service';
import { SocialSessionService } from '../social-session.service';
import { SocialAccount, VerifiedSocialIdentity } from '../social.types';

export const LINK_CHALLENGE_TTL_MS = 10 * 60 * 1000;

export interface SocialLoginInput extends SocialProof {
  /** Nome que a Apple entrega só no primeiro login, no app (não vem no token). */
  name?: string;
  device_token?: string;
}

export type SocialLoginResult =
  | Awaited<ReturnType<SocialSessionService['issue']>>
  | {
      status: 'link_required';
      link_challenge_id: string;
      email_masked: string;
    };

export const maskEmail = (email: string): string => {
  const [local, domain = ''] = email.split('@');
  const head = local.slice(0, Math.min(2, local.length));
  return `${head}${'*'.repeat(Math.max(1, local.length - head.length))}@${domain}`;
};

const pickName = (...candidates: Array<string | null | undefined>): string => {
  for (const raw of candidates) {
    const name = (raw ?? '').replace(/\s+/g, ' ').trim().slice(0, 80);
    if (name.length >= 2 && !hasProhibitedTerm(name, 'customer')) return name;
  }
  return 'Cliente';
};

@Injectable()
export class SocialLoginUseCase {
  private readonly logger = new Logger(SocialLoginUseCase.name);

  constructor(
    private readonly resolver: SocialIdentityResolver,
    private readonly accounts: SocialAccountRepository,
    private readonly sessions: SocialSessionService,
    private readonly limiter: SocialRateLimiter,
    private readonly mailValidation: MailValidationService,
    private readonly rmq: RmqService,
  ) {}

  async execute(
    input: SocialLoginInput,
    ctx: { ip?: string; now?: Date },
  ): Promise<SocialLoginResult> {
    const now = ctx.now ?? new Date();
    if (!(await this.limiter.allow(`login:ip:${ctx.ip ?? 'na'}`, 20, 600))) {
      throw new BadRequestException(
        'Muitas tentativas. Aguarde alguns minutos.',
      );
    }

    const { identity } = await this.resolver.resolve(input, now);

    const existing = await this.accounts.findByIdentity(
      identity.provider,
      identity.subject,
    );
    if (existing) return this.sessions.issue(existing);

    const email = identity.email;
    if (!email || !identity.emailVerified) {
      throw new BadRequestException(
        'O provedor não confirmou um e-mail para esta conta.',
      );
    }

    if (!identity.isPrivateEmail) {
      const sameEmail = await this.accounts.findCustomerByEmail(email);
      if (sameEmail) return this.startLink(sameEmail, identity, email, now);
    }

    try {
      const account = await this.accounts.createAccount({
        provider: identity.provider,
        subject: identity.subject,
        email,
        name: pickName(identity.name, input.name),
        deviceToken: input.device_token?.trim() || undefined,
        claimEmailOnPerson: !identity.isPrivateEmail,
      });
      await this.sendWelcome(account, email);
      return this.sessions.issue(account);
    } catch (e) {
      const lostRace =
        e instanceof IdentityAlreadyExistsError ||
        e instanceof EmailAlreadyUsedError;
      if (lostRace) {
        // outra chamada criou a conta agora: se a identidade é esta, entra por ela
        const winner = await this.accounts.findByIdentity(
          identity.provider,
          identity.subject,
        );
        if (winner) return this.sessions.issue(winner);
      }
      if (e instanceof EmailAlreadyUsedError) {
        const sameEmail = await this.accounts.findCustomerByEmail(email);
        if (sameEmail) return this.startLink(sameEmail, identity, email, now);
      }
      throw e;
    }
  }

  private async startLink(
    account: SocialAccount,
    identity: VerifiedSocialIdentity,
    email: string,
    now: Date,
  ): Promise<SocialLoginResult> {
    const emailHash = createHash('sha256').update(email).digest('hex');
    if (!(await this.limiter.allow(`link:email:${emailHash}`, 3, 3600))) {
      throw new BadRequestException(
        'Muitas tentativas para este e-mail. Aguarde um pouco.',
      );
    }
    const challenge = await this.accounts.createLinkChallenge({
      userId: account.userId,
      provider: identity.provider,
      subject: identity.subject,
      email,
      expiresAt: new Date(now.getTime() + LINK_CHALLENGE_TTL_MS),
    });
    // o id do desafio é o request_id do código; só quem recebeu a resposta o conhece
    await this.mailValidation.sendCode({
      to: email,
      type: SendMailTypeEnum.VALIDATION_CODE,
      user_type: UserTypeEnum.CUSTOMER,
      request_id: challenge.id,
    });
    return {
      status: 'link_required',
      link_challenge_id: challenge.id,
      email_masked: maskEmail(email),
    };
  }

  private async sendWelcome(account: SocialAccount, email: string) {
    try {
      await this.rmq.publishToQueue({
        payload: new SendWelcomeMailDto({
          to: email,
          firstName: getFirstName(account.name),
        }),
        routingKey:
          MESSAGING_QUEUES.MAIL_NOTIFICATIONS.SEND_WELCOME_CUSTOMER_MAIL_QUEUE,
      });
    } catch {
      this.logger.warn('Falha ao enfileirar e-mail de boas-vindas');
    }
  }
}
