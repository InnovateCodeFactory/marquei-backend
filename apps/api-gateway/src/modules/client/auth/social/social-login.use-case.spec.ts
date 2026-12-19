import { BadRequestException } from '@nestjs/common';
import { SocialIdentityResolver } from './social-identity-resolver.service';
import { EmailAlreadyUsedError, IdentityAlreadyExistsError } from './ports';
import { SocialChallenge } from './social.types';
import {
  FakeAppleVerifier,
  FakeChallengeStore,
  FakeGoogleExchanger,
  FakeGoogleVerifier,
  FakeRateLimiter,
  InMemorySocialAccountRepository,
} from './testing/social.fakes';
import {
  SocialLoginUseCase,
  maskEmail,
} from './use-cases/social-login.use-case';

const NOW = new Date('2026-12-18T12:00:00Z');

const googleChallenge = (
  over: Partial<SocialChallenge> = {},
): SocialChallenge => ({
  id: 'chal-google-0001',
  provider: 'google',
  platform: 'ios',
  clientId: '111-abc.apps.googleusercontent.com',
  redirectUri: 'com.googleusercontent.apps.111-abc:/oauthredirect',
  nonce: 'nonce-1',
  state: 'state-12345678',
  ...over,
});

function build() {
  const challenges = new FakeChallengeStore();
  const exchanger = new FakeGoogleExchanger();
  const googleVerifier = new FakeGoogleVerifier();
  const appleVerifier = new FakeAppleVerifier();
  const accounts = new InMemorySocialAccountRepository();
  const limiter = new FakeRateLimiter();
  const sessions = {
    issue: jest.fn(async (a: any) => ({
      status: 'authenticated',
      userId: a.userId,
      created: !!a.created,
    })),
  };
  const mail = { sendCode: jest.fn(async () => ({ request_id: 'x' })) };
  const rmq = { publishToQueue: jest.fn(async () => undefined) };
  const resolver = new SocialIdentityResolver(
    challenges,
    exchanger,
    googleVerifier,
    appleVerifier,
  );
  const uc = new SocialLoginUseCase(
    resolver,
    accounts,
    sessions as any,
    limiter,
    mail as any,
    rmq as any,
  );
  return {
    challenges,
    exchanger,
    googleVerifier,
    appleVerifier,
    accounts,
    limiter,
    sessions,
    mail,
    rmq,
    uc,
  };
}

const googleInput = (over: any = {}) => ({
  provider: 'google' as const,
  challengeId: 'chal-google-0001',
  state: 'state-12345678',
  code: 'auth-code',
  codeVerifier: 'v'.repeat(43),
  ...over,
});

describe('SocialLoginUseCase (Google)', () => {
  it('conta nova: cria usuário, envia boas-vindas e devolve sessão com perfil incompleto', async () => {
    const t = build();
    await t.challenges.save(googleChallenge());
    const res: any = await t.uc.execute(googleInput(), {
      ip: '1.1.1.1',
      now: NOW,
    });
    expect(res.status).toBe('authenticated');
    expect(res.created).toBe(true);
    expect(t.rmq.publishToQueue).toHaveBeenCalledTimes(1);
    // client ID, redirect e verificador do código vêm do desafio, nunca do pedido
    expect(t.exchanger.calls[0]).toMatchObject({
      clientId: '111-abc.apps.googleusercontent.com',
      redirectUri: 'com.googleusercontent.apps.111-abc:/oauthredirect',
    });
    expect(t.googleVerifier.seen[0]).toMatchObject({ nonce: 'nonce-1' });
  });

  it('segundo login com o mesmo sub entra pela identidade, sem criar de novo', async () => {
    const t = build();
    await t.challenges.save(googleChallenge());
    const first: any = await t.uc.execute(googleInput(), { now: NOW });
    await t.challenges.save(googleChallenge({ id: 'chal-google-0002' }));
    const second: any = await t.uc.execute(
      googleInput({ challengeId: 'chal-google-0002' }),
      { now: NOW },
    );
    expect(second.userId).toBe(first.userId);
    expect(t.rmq.publishToQueue).toHaveBeenCalledTimes(1);
  });

  it('desafio é de uso único: reaproveitar falha', async () => {
    const t = build();
    await t.challenges.save(googleChallenge());
    await t.uc.execute(googleInput(), { now: NOW });
    await expect(
      t.uc.execute(googleInput(), { now: NOW }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('state diferente do desafio é recusado e o desafio é consumido', async () => {
    const t = build();
    await t.challenges.save(googleChallenge());
    await expect(
      t.uc.execute(googleInput({ state: 'outro-state-123' }), { now: NOW }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(t.challenges.items.size).toBe(0);
    expect(t.exchanger.calls).toHaveLength(0);
  });

  it('desafio de outro provedor não vale', async () => {
    const t = build();
    await t.challenges.save(googleChallenge({ provider: 'apple' }));
    await expect(
      t.uc.execute(googleInput(), { now: NOW }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('e-mail não verificado pelo provedor é recusado', async () => {
    const t = build();
    t.googleVerifier.identity = {
      ...t.googleVerifier.identity,
      emailVerified: false,
    };
    await t.challenges.save(googleChallenge());
    await expect(t.uc.execute(googleInput(), { now: NOW })).rejects.toThrow(
      /não confirmou/,
    );
    expect(t.accounts.users.size).toBe(0);
  });

  it('e-mail de conta existente: pede o código por e-mail e não entra', async () => {
    const t = build();
    const existing = t.accounts.seedUser({ email: 'ana@exemplo.com' });
    await t.challenges.save(googleChallenge());
    const res: any = await t.uc.execute(googleInput(), { now: NOW });
    expect(res.status).toBe('link_required');
    expect(res.email_masked).toBe('an*@exemplo.com');
    expect(t.sessions.issue).not.toHaveBeenCalled();
    expect(t.mail.sendCode).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'ana@exemplo.com',
        request_id: res.link_challenge_id,
      }),
    );
    expect(t.accounts.links.get(res.link_challenge_id)?.userId).toBe(
      existing.userId,
    );
    expect(await t.accounts.hasIdentity(existing.userId)).toBe(false);
  });

  it('pedidos de vínculo para o mesmo e-mail têm teto por hora', async () => {
    const t = build();
    t.accounts.seedUser({ email: 'ana@exemplo.com' });
    for (let i = 0; i < 3; i++) {
      await t.challenges.save(googleChallenge({ id: `chal-google-000${i}` }));
      await t.uc.execute(googleInput({ challengeId: `chal-google-000${i}` }), {
        now: NOW,
      });
    }
    await t.challenges.save(googleChallenge({ id: 'chal-google-0009' }));
    await expect(
      t.uc.execute(googleInput({ challengeId: 'chal-google-0009' }), {
        now: NOW,
      }),
    ).rejects.toThrow(/Muitas tentativas/);
  });

  it('corrida na criação com a mesma identidade: relê e entra pela vencedora', async () => {
    const t = build();
    await t.challenges.save(googleChallenge());
    let winnerId = '';
    t.accounts.failNextCreateWith = new IdentityAlreadyExistsError();
    t.accounts.onRace = () => {
      const winner = t.accounts.seedUser({ email: 'ana@exemplo.com' });
      winnerId = winner.userId;
      t.accounts.users
        .get(winner.userId)!
        .identities.push({ provider: 'google', subject: 'g-sub-1' });
    };
    const res: any = await t.uc.execute(googleInput(), { now: NOW });
    expect(res.status).toBe('authenticated');
    expect(res.userId).toBe(winnerId);
    expect(t.accounts.users.size).toBe(1);
  });

  it('corrida com a mesma identidade que esbarra no e-mail: entra pela vencedora, sem pedir vínculo', async () => {
    const t = build();
    await t.challenges.save(googleChallenge());
    let winnerId = '';
    t.accounts.failNextCreateWith = new EmailAlreadyUsedError();
    t.accounts.onRace = () => {
      const winner = t.accounts.seedUser({ email: 'ana@exemplo.com' });
      winnerId = winner.userId;
      t.accounts.users
        .get(winner.userId)!
        .identities.push({ provider: 'google', subject: 'g-sub-1' });
    };
    const res: any = await t.uc.execute(googleInput(), { now: NOW });
    expect(res.status).toBe('authenticated');
    expect(res.userId).toBe(winnerId);
    expect(t.mail.sendCode).not.toHaveBeenCalled();
  });

  it('corrida de e-mail na criação cai no caminho de vínculo', async () => {
    const t = build();
    await t.challenges.save(googleChallenge());
    t.accounts.failNextCreateWith = new EmailAlreadyUsedError();
    t.accounts.onRace = () => {
      t.accounts.seedUser({ email: 'ana@exemplo.com' });
    };
    const res: any = await t.uc.execute(googleInput(), { now: NOW });
    expect(res.status).toBe('link_required');
  });

  it('limite por IP no login', async () => {
    const t = build();
    for (let i = 0; i < 20; i++) {
      await t.challenges.save(googleChallenge({ id: `c-${i}-padding` }));
      await t.uc
        .execute(
          googleInput({
            challengeId: `c-${i}-padding`,
            state: 'bad-state-123',
          }),
          { ip: '9.9.9.9', now: NOW },
        )
        .catch(() => undefined);
    }
    await expect(
      t.uc.execute(googleInput(), { ip: '9.9.9.9', now: NOW }),
    ).rejects.toThrow(/Muitas tentativas/);
  });
});

describe('SocialLoginUseCase (Apple)', () => {
  const appleChallenge = (): SocialChallenge => ({
    id: 'chal-apple-0001',
    provider: 'apple',
    platform: 'ios',
    clientId: 'com.innovatecode.marqueiclientes',
    redirectUri: null,
    nonce: 'nonce-apple',
    state: 'state-apple-1',
  });

  it('e-mail relay: cria conta própria e a Person não fica com o e-mail', async () => {
    const t = build();
    await t.challenges.save(appleChallenge());
    const res: any = await t.uc.execute(
      {
        provider: 'apple',
        challengeId: 'chal-apple-0001',
        identityToken: 'tok',
        name: 'Bruno Lima',
      },
      { now: NOW },
    );
    expect(res.status).toBe('authenticated');
    expect(res.created).toBe(true);
    expect(t.accounts.lastCreateInput).toMatchObject({
      claimEmailOnPerson: false,
      name: 'Bruno Lima',
    });
    expect(t.mail.sendCode).not.toHaveBeenCalled();
  });

  it('e-mail real verificado de uma conta existente pede o código, como no Google', async () => {
    const t = build();
    t.accounts.seedUser({ email: 'bruno@exemplo.com' });
    t.appleVerifier.identity = {
      ...t.appleVerifier.identity,
      email: 'bruno@exemplo.com',
      isPrivateEmail: false,
    };
    await t.challenges.save(appleChallenge());
    const res: any = await t.uc.execute(
      {
        provider: 'apple',
        challengeId: 'chal-apple-0001',
        identityToken: 'tok',
      },
      { now: NOW },
    );
    expect(res.status).toBe('link_required');
  });

  it('sem identityToken, recusa', async () => {
    const t = build();
    await t.challenges.save(appleChallenge());
    await expect(
      t.uc.execute(
        { provider: 'apple', challengeId: 'chal-apple-0001' },
        { now: NOW },
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('maskEmail', () => {
  it('mantém só o começo do usuário', () => {
    expect(maskEmail('carlos@x.com')).toBe('ca****@x.com');
    expect(maskEmail('a@x.com')).toBe('a*@x.com');
  });
});
