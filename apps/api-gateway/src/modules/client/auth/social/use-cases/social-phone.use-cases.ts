import { UserTypeEnum } from '@app/shared/enum';
import { RedisService } from '@app/shared/modules/redis/redis.service';
import { CurrentUser } from '@app/shared/types/app-request';
import { formatPhoneNumber, normalizePhoneNational } from '@app/shared/utils';
import {
  BadRequestException,
  ConflictException,
  Injectable,
} from '@nestjs/common';
import { WhatsAppValidationService } from '../../../../../shared/services';
import { randomBytes } from 'crypto';
import {
  CustomerPhoneRepository,
  PhoneInUseError,
  PhoneMergeBlockedError,
  SocialAccountRepository,
  SocialRateLimiter,
} from '../ports';

const phoneKey = (requestId: string) => `social:phone:${requestId}`;
const TTL_SECONDS = 10 * 60;

export const maskPhone = (national: string): string => {
  const formatted = formatPhoneNumber(national);
  const digits = formatted.replace(/\D/g, '');
  const keepFrom = digits.length - 4;
  let seen = 0;
  return formatted.replace(/\d/g, (d) => (seen++ < keepFrom ? '*' : d));
};

@Injectable()
export class RequestSocialPhoneUseCase {
  constructor(
    private readonly accounts: SocialAccountRepository,
    private readonly phones: CustomerPhoneRepository,
    private readonly redis: RedisService,
    private readonly whatsapp: WhatsAppValidationService,
    private readonly limiter: SocialRateLimiter,
  ) {}

  async execute(input: { phone: string }, user: CurrentUser) {
    if (!(await this.limiter.allow(`phone-req:user:${user.id}`, 5, 3600))) {
      throw new BadRequestException(
        'Muitos pedidos de código. Tente de novo em instantes.',
      );
    }
    const phone = normalizePhoneNational(input.phone);
    if (!phone) throw new BadRequestException('Telefone inválido');

    const account = await this.accounts.loadAccount(user.id);
    if (!account) throw new BadRequestException('Conta não encontrada');
    if (account.phone) {
      throw new BadRequestException('Seu perfil já tem um telefone.');
    }

    const owner = await this.phones.findPhoneOwner(phone);
    if (owner?.hasUser) {
      throw new ConflictException(
        'Este telefone já está em uso em outra conta.',
      );
    }

    const request_id = randomBytes(18).toString('base64url');
    await this.redis.set({
      key: phoneKey(request_id),
      value: JSON.stringify({ userId: user.id, phone }),
      ttlInSeconds: TTL_SECONDS,
    });
    await this.whatsapp.sendCode({
      phone_number: phone,
      user_type: UserTypeEnum.CUSTOMER,
      request_id,
    });
    return { request_id, phone: maskPhone(phone) };
  }
}

@Injectable()
export class CompleteSocialPhoneUseCase {
  constructor(
    private readonly phones: CustomerPhoneRepository,
    private readonly redis: RedisService,
    private readonly whatsapp: WhatsAppValidationService,
    private readonly limiter: SocialRateLimiter,
  ) {}

  async execute(
    input: { request_id: string; code: string },
    user: CurrentUser,
    ctx: { ip?: string; userAgent?: string },
  ) {
    if (!(await this.limiter.allow(`phone-confirm:user:${user.id}`, 10, 600))) {
      throw new BadRequestException(
        'Muitas tentativas. Aguarde alguns minutos.',
      );
    }
    const raw = await this.redis.get({ key: phoneKey(input.request_id) });
    let pending: { userId?: string; phone?: string } | null = null;
    try {
      pending = raw ? JSON.parse(raw) : null;
    } catch {
      pending = null;
    }
    if (!pending?.phone || pending.userId !== user.id) {
      throw new BadRequestException('Requisição inválida ou expirada');
    }

    const valid = await this.whatsapp.validateCode({
      code: input.code,
      request_id: input.request_id,
      ip: ctx.ip,
      user_agent: ctx.userAgent,
    });
    if (!valid) throw new BadRequestException('Código inválido ou expirado');
    await this.redis.del({ key: phoneKey(input.request_id) });

    try {
      const { personId } = await this.phones.attachPhone({
        userId: user.id,
        phone: pending.phone,
      });
      // o cache do usuário guarda o personId, que pode ter mudado
      await this.redis.clearCurrentUserCustomerFromRequest({ userId: user.id });
      return { phone: pending.phone, personId };
    } catch (e) {
      if (e instanceof PhoneInUseError) {
        throw new ConflictException(
          'Este telefone já está em uso em outra conta.',
        );
      }
      if (e instanceof PhoneMergeBlockedError) {
        throw new ConflictException(
          'Não foi possível confirmar este telefone. Fale com o suporte.',
        );
      }
      throw e;
    }
  }
}
