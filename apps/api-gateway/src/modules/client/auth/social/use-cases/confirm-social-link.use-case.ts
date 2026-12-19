import { TokenService } from '@app/shared/services';
import {
  BadRequestException,
  ConflictException,
  Injectable,
} from '@nestjs/common';
import { MailValidationService } from '../../../../../shared/services';
import {
  IdentityTakenError,
  SocialAccountRepository,
  SocialRateLimiter,
} from '../ports';
import { SocialSessionService } from '../social-session.service';

const INVALID = 'Código inválido ou expirado.';

@Injectable()
export class ConfirmSocialLinkUseCase {
  constructor(
    private readonly accounts: SocialAccountRepository,
    private readonly sessions: SocialSessionService,
    private readonly limiter: SocialRateLimiter,
    private readonly mailValidation: MailValidationService,
    private readonly tokens: TokenService,
  ) {}

  async execute(
    input: { link_challenge_id: string; code: string },
    ctx: { ip?: string; userAgent?: string; now?: Date },
  ) {
    const now = ctx.now ?? new Date();
    if (
      !(await this.limiter.allow(`link-confirm:ip:${ctx.ip ?? 'na'}`, 10, 600))
    ) {
      throw new BadRequestException(
        'Muitas tentativas. Aguarde alguns minutos.',
      );
    }

    const open = await this.accounts.findOpenLinkChallenge(
      input.link_challenge_id,
      now,
    );
    if (!open) throw new BadRequestException(INVALID);

    // confere o código enviado por e-mail (limite de tentativas no próprio serviço)
    await this.mailValidation.validateCode({
      request_id: open.id,
      code: input.code,
      ip: ctx.ip,
      user_agent: ctx.userAgent,
    });

    // uso único: quem perde a corrida não vincula
    const claimed = await this.accounts.claimLinkChallenge(open.id, now);
    if (!claimed) throw new BadRequestException(INVALID);

    try {
      await this.accounts.addIdentity({
        userId: claimed.userId,
        provider: claimed.provider,
        subject: claimed.providerSubject,
        email: claimed.email,
      });
    } catch (e) {
      if (e instanceof IdentityTakenError) {
        throw new ConflictException(
          'Esta conta do provedor já está vinculada a outro cadastro.',
        );
      }
      throw e;
    }

    // derruba os refresh tokens já emitidos (o access vive até expirar)
    await this.tokens.revokeAllForUser(claimed.userId);

    const account = await this.accounts.loadAccount(claimed.userId);
    if (!account) throw new BadRequestException(INVALID);
    return this.sessions.issue(account);
  }
}
