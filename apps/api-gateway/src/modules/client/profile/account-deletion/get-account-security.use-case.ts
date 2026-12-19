import { CurrentUser } from '@app/shared/types/app-request';
import { Injectable, NotFoundException } from '@nestjs/common';
import { AccountDeletionRepository } from './account-deletion.port';

/** O app usa para escolher como pedir a confirmação antes de excluir a conta. */
@Injectable()
export class GetAccountSecurityUseCase {
  constructor(private readonly repo: AccountDeletionRepository) {}

  async execute(user: CurrentUser) {
    const subject = await this.repo.load(user.id);
    if (!subject) throw new NotFoundException('Conta não encontrada.');
    return {
      providers: Array.from(new Set(subject.identities.map((i) => i.provider))),
    };
  }
}
