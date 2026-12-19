import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import { SocialIdentityResolver } from '../../auth/social/social-identity-resolver.service';
import { SocialChallenge } from '../../auth/social/social.types';
import {
  FakeAppleVerifier,
  FakeChallengeStore,
  FakeGoogleExchanger,
  FakeGoogleVerifier,
  FakeRateLimiter,
} from '../../auth/social/testing/social.fakes';
import {
  AccountDeletionRepository,
  DeletionSubject,
  OpenAppointmentsError,
} from './account-deletion.port';
import { DeleteCustomerAccountUseCase } from './delete-customer-account.use-case';

const NOW = new Date('2026-12-18T12:00:00Z');

class FakeDeletionRepo extends AccountDeletionRepository {
  subject: DeletionSubject | null = {
    userId: 'u1',
    personId: 'p1',
    passwordHash: 'hash-da-senha',
    identities: [],
  };
  open = 0;
  anonymized: any[] = [];
  storageKeys = ['avatars/u1/a.png'];
  async load() {
    return this.subject;
  }
  async countOpenFutureAppointments() {
    return this.open;
  }
  async anonymize(input: any) {
    this.anonymized.push(input);
    return { storageKeys: this.storageKeys };
  }
}

function build() {
  const repo = new FakeDeletionRepo();
  const challenges = new FakeChallengeStore();
  const google = new FakeGoogleVerifier();
  const apple = new FakeAppleVerifier();
  const resolver = new SocialIdentityResolver(
    challenges,
    new FakeGoogleExchanger(),
    google,
    apple,
  );
  const hashing = {
    compare: jest.fn(
      async (plain: string, hash: string) =>
        hash === `hash-de-${plain}` ||
        (plain === 'senha-certa' && hash === 'hash-da-senha'),
    ),
    hash: jest.fn(async () => 'hash-aleatorio'),
  };
  const tokens = { revokeAllForUser: jest.fn(async () => undefined) };
  const fileSystem = { delete: jest.fn(async () => ({ deleted: true })) };
  const redis = { clearCurrentUserCustomerFromRequest: jest.fn(async () => 1) };
  const limiter = new FakeRateLimiter();
  const revoker = {
    isConfigured: jest.fn(() => true),
    revokeByAuthorizationCode: jest.fn(async () => undefined),
  };
  const uc = new DeleteCustomerAccountUseCase(
    repo,
    resolver,
    hashing as any,
    tokens as any,
    fileSystem as any,
    redis as any,
    limiter,
    revoker as any,
  );
  return {
    repo,
    challenges,
    google,
    apple,
    hashing,
    tokens,
    fileSystem,
    redis,
    revoker,
    limiter,
    uc,
  };
}

const appleChallenge = (): SocialChallenge => ({
  id: 'chal-apple-0001',
  provider: 'apple',
  platform: 'ios',
  clientId: 'com.innovatecode.marqueiclientes',
  redirectUri: null,
  nonce: 'n',
  state: 's',
});

describe('DeleteCustomerAccountUseCase', () => {
  it('senha certa: anonimiza, derruba sessões, limpa cache e apaga arquivos', async () => {
    const t = build();
    await t.uc.execute(
      { password: 'senha-certa' },
      { id: 'u1', user_type: 'CUSTOMER' } as any,
      NOW,
    );
    expect(t.repo.anonymized).toEqual([
      {
        userId: 'u1',
        personId: 'p1',
        passwordHash: 'hash-aleatorio',
        now: NOW,
      },
    ]);
    expect(t.tokens.revokeAllForUser).toHaveBeenCalledWith('u1');
    expect(t.redis.clearCurrentUserCustomerFromRequest).toHaveBeenCalledWith({
      userId: 'u1',
    });
    expect(t.fileSystem.delete).toHaveBeenCalledWith('avatars/u1/a.png');
  });

  it('senha errada: nada é alterado', async () => {
    const t = build();
    await expect(
      t.uc.execute({ password: 'errada' }, { id: 'u1' } as any, NOW),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(t.repo.anonymized).toHaveLength(0);
    expect(t.tokens.revokeAllForUser).not.toHaveBeenCalled();
  });

  it('sem prova de identidade, recusa', async () => {
    const t = build();
    await expect(
      t.uc.execute({}, { id: 'u1' } as any, NOW),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('agendamento futuro ativo bloqueia a exclusão', async () => {
    const t = build();
    t.repo.open = 2;
    await expect(
      t.uc.execute({ password: 'senha-certa' }, { id: 'u1' } as any, NOW),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(t.repo.anonymized).toHaveLength(0);
  });

  it('prova Apple de outra conta não vale', async () => {
    const t = build();
    t.repo.subject!.identities = [{ provider: 'apple', subject: 'outro-sub' }];
    await t.challenges.save(appleChallenge());
    await expect(
      t.uc.execute(
        {
          social: {
            provider: 'apple',
            challengeId: 'chal-apple-0001',
            identityToken: 'tok',
          },
        },
        { id: 'u1' } as any,
        NOW,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(t.repo.anonymized).toHaveLength(0);
  });

  it('conta Apple: reautentica, revoga o token da Apple e anonimiza', async () => {
    const t = build();
    t.repo.subject!.identities = [{ provider: 'apple', subject: 'a-sub-1' }];
    await t.challenges.save(appleChallenge());
    await t.uc.execute(
      {
        social: {
          provider: 'apple',
          challengeId: 'chal-apple-0001',
          identityToken: 'tok',
          authorizationCode: 'auth-code-apple',
        },
      },
      { id: 'u1' } as any,
      NOW,
    );
    expect(t.revoker.revokeByAuthorizationCode).toHaveBeenCalledWith({
      authorizationCode: 'auth-code-apple',
    });
    expect(t.repo.anonymized).toHaveLength(1);
  });

  it('falha na Apple não impede a exclusão do dado pessoal', async () => {
    const t = build();
    t.repo.subject!.identities = [{ provider: 'apple', subject: 'a-sub-1' }];
    t.revoker.revokeByAuthorizationCode.mockRejectedValueOnce(
      new Error('apple fora'),
    );
    await t.challenges.save(appleChallenge());
    await t.uc.execute(
      {
        social: {
          provider: 'apple',
          challengeId: 'chal-apple-0001',
          identityToken: 'tok',
          authorizationCode: 'c',
        },
      },
      { id: 'u1' } as any,
      NOW,
    );
    expect(t.repo.anonymized).toHaveLength(1);
  });

  it('conta com Apple e revogação ligada, sem o código da Apple: recusa e não altera nada', async () => {
    const t = build();
    t.repo.subject!.identities = [{ provider: 'apple', subject: 'a-sub-1' }];
    await expect(
      t.uc.execute({ password: 'senha-certa' }, { id: 'u1' } as any, NOW),
    ).rejects.toThrow('Confirme com a Apple');
    expect(t.repo.anonymized).toHaveLength(0);
    expect(t.revoker.revokeByAuthorizationCode).not.toHaveBeenCalled();
  });

  it('agendamento futuro que surge dentro da transação vira 409, sem revogar a Apple nem mexer em sessão', async () => {
    const t = build();
    t.repo.subject!.identities = [{ provider: 'apple', subject: 'a-sub-1' }];
    await t.challenges.save(appleChallenge());
    t.repo.anonymize = async () => {
      throw new OpenAppointmentsError();
    };
    await expect(
      t.uc.execute(
        {
          social: {
            provider: 'apple',
            challengeId: 'chal-apple-0001',
            identityToken: 'tok',
            authorizationCode: 'c',
          },
        },
        { id: 'u1' } as any,
        NOW,
      ),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(t.revoker.revokeByAuthorizationCode).not.toHaveBeenCalled();
    expect(t.tokens.revokeAllForUser).not.toHaveBeenCalled();
    expect(t.fileSystem.delete).not.toHaveBeenCalled();
  });

  it('falha ao apagar arquivo não desfaz a exclusão', async () => {
    const t = build();
    t.fileSystem.delete.mockRejectedValueOnce(new Error('r2 fora'));
    await expect(
      t.uc.execute({ password: 'senha-certa' }, { id: 'u1' } as any, NOW),
    ).resolves.toBeNull();
  });
});
