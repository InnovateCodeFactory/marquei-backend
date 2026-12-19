import {
  FileSystemService,
  HashingService,
  TokenService,
} from '@app/shared/services';
import { RedisService } from '@app/shared/modules/redis/redis.service';
import { CurrentUser } from '@app/shared/types/app-request';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
} from '@nestjs/common';
import { randomBytes } from 'crypto';
import { AppleTokenRevoker, SocialRateLimiter } from '../../auth/social/ports';
import {
  SocialIdentityResolver,
  SocialProof,
} from '../../auth/social/social-identity-resolver.service';
import {
  AccountDeletionRepository,
  OpenAppointmentsError,
} from './account-deletion.port';

export interface DeleteAccountInput {
  password?: string;
  social?: SocialProof & { authorizationCode?: string };
}

@Injectable()
export class DeleteCustomerAccountUseCase {
  private readonly logger = new Logger(DeleteCustomerAccountUseCase.name);

  constructor(
    private readonly repo: AccountDeletionRepository,
    private readonly resolver: SocialIdentityResolver,
    private readonly hashing: HashingService,
    private readonly tokens: TokenService,
    private readonly fileSystem: FileSystemService,
    private readonly redis: RedisService,
    private readonly limiter: SocialRateLimiter,
    private readonly appleRevoker: AppleTokenRevoker,
  ) {}

  async execute(
    input: DeleteAccountInput,
    user: CurrentUser,
    now: Date = new Date(),
  ) {
    if (!(await this.limiter.allow(`delete-account:user:${user.id}`, 5, 600))) {
      throw new BadRequestException(
        'Muitas tentativas. Aguarde alguns minutos.',
      );
    }
    const subject = await this.repo.load(user.id);
    if (!subject) throw new BadRequestException('Conta não encontrada.');

    // 1) prova de posse: senha, ou novo login no provedor ligado à conta
    let appleAuthorizationCode: string | undefined;
    if (input.social) {
      const { identity } = await this.resolver.resolve(input.social, now);
      const owns = subject.identities.some(
        (i) =>
          i.provider === identity.provider && i.subject === identity.subject,
      );
      if (!owns) {
        throw new ForbiddenException(
          'Esta conta do provedor não pertence ao seu cadastro.',
        );
      }
      if (identity.provider === 'apple') {
        appleAuthorizationCode = input.social.authorizationCode;
      }
    } else if (input.password) {
      const ok = await this.hashing.compare(
        input.password,
        subject.passwordHash,
      );
      if (!ok) throw new ForbiddenException('Senha incorreta.');
    } else {
      throw new BadRequestException(
        'Confirme sua identidade para excluir a conta.',
      );
    }

    // 2) compromisso aberto impede a exclusão
    if (subject.personId) {
      const open = await this.repo.countOpenFutureAppointments(
        subject.personId,
        now,
      );
      if (open > 0) {
        throw new ConflictException(
          'Você tem agendamentos futuros. Cancele-os antes de excluir a conta.',
        );
      }
    }

    // 3) revoga o acesso do app à conta Apple, quando há o que revogar. Com a
    // revogação ligada, sem o código da Apple a conta não sai: a Apple exige
    // que o acesso seja revogado na exclusão.
    const hasApple = subject.identities.some((i) => i.provider === 'apple');
    if (
      hasApple &&
      this.appleRevoker.isConfigured() &&
      !appleAuthorizationCode
    ) {
      throw new BadRequestException(
        'Confirme com a Apple para excluir a conta.',
      );
    }

    // 4) anonimiza e encerra sessões
    const passwordHash = await this.hashing.hash(
      randomBytes(48).toString('base64url'),
    );
    let storageKeys: string[];
    try {
      ({ storageKeys } = await this.repo.anonymize({
        userId: subject.userId,
        personId: subject.personId,
        passwordHash,
        now,
      }));
    } catch (e: any) {
      if (e instanceof OpenAppointmentsError) {
        throw new ConflictException(
          'Você tem agendamentos futuros. Cancele-os antes de excluir a conta.',
        );
      }
      throw e;
    }
    // cache primeiro: com o e-mail anonimizado o AuthGuard já recusa o token antigo
    await this.redis.clearCurrentUserCustomerFromRequest({
      userId: subject.userId,
    });
    try {
      await this.tokens.revokeAllForUser(subject.userId);
    } catch {
      this.logger.error('Falha ao revogar sessões de conta excluída');
    }
    // a revogação na Apple é irreversível: só depois do commit, falha vai ao log
    if (hasApple) {
      await this.revokeApple(appleAuthorizationCode);
    }

    // 5) arquivos saem do storage depois do commit; falha aqui não desfaz a conta
    for (const key of storageKeys) {
      try {
        await this.fileSystem.delete(key);
      } catch {
        this.logger.warn('Falha ao apagar arquivo de conta excluída');
      }
    }
    return null;
  }

  private async revokeApple(authorizationCode?: string) {
    if (!this.appleRevoker.isConfigured()) {
      this.logger.warn(
        'Conta Apple excluída sem revogação: chave não configurada',
      );
      return;
    }
    if (!authorizationCode) {
      this.logger.warn(
        'Conta Apple excluída sem authorization code para revogar',
      );
      return;
    }
    try {
      await this.appleRevoker.revokeByAuthorizationCode({ authorizationCode });
    } catch {
      // a exclusão segue: o dado da pessoa sai, e o erro fica no log
      this.logger.error(
        'Falha ao revogar o token da Apple na exclusão de conta',
      );
    }
  }
}
