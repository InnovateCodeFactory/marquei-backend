import { BadRequestException, ConflictException } from '@nestjs/common';
import {
  FakeRateLimiter,
  InMemorySocialAccountRepository,
} from '../testing/social.fakes';
import { ConfirmSocialLinkUseCase } from './confirm-social-link.use-case';

const NOW = new Date('2026-12-18T12:00:00Z');

async function build() {
  const accounts = new InMemorySocialAccountRepository();
  const user = accounts.seedUser({ email: 'ana@exemplo.com' });
  const link = await accounts.createLinkChallenge({
    userId: user.userId,
    provider: 'google',
    subject: 'g-sub-1',
    email: 'ana@exemplo.com',
    expiresAt: new Date(NOW.getTime() + 600_000),
  });
  const mail = { validateCode: jest.fn(async () => true) };
  const tokens = { revokeAllForUser: jest.fn(async () => undefined) };
  const sessions = {
    issue: jest.fn(async (a: any) => ({
      status: 'authenticated',
      userId: a.userId,
    })),
  };
  const uc = new ConfirmSocialLinkUseCase(
    accounts,
    sessions as any,
    new FakeRateLimiter(),
    mail as any,
    tokens as any,
  );
  return { accounts, user, link, mail, tokens, sessions, uc };
}

describe('ConfirmSocialLinkUseCase', () => {
  it('código certo: vincula, derruba os refresh tokens e devolve sessão', async () => {
    const t = await build();
    const res: any = await t.uc.execute(
      { link_challenge_id: t.link.id, code: '123456' },
      { now: NOW },
    );
    expect(res.userId).toBe(t.user.userId);
    expect(await t.accounts.hasIdentity(t.user.userId)).toBe(true);
    expect(t.tokens.revokeAllForUser).toHaveBeenCalledWith(t.user.userId);
    expect(t.mail.validateCode).toHaveBeenCalledWith(
      expect.objectContaining({ request_id: t.link.id, code: '123456' }),
    );
  });
  it('código errado não vincula nem consome o desafio', async () => {
    const t = await build();
    t.mail.validateCode.mockRejectedValueOnce(
      new BadRequestException('Código inválido'),
    );
    await expect(
      t.uc.execute(
        { link_challenge_id: t.link.id, code: '000000' },
        { now: NOW },
      ),
    ).rejects.toThrow(/inválido/);
    expect(await t.accounts.hasIdentity(t.user.userId)).toBe(false);
    expect(t.accounts.links.get(t.link.id)?.usedAt).toBeNull();
    expect(t.tokens.revokeAllForUser).not.toHaveBeenCalled();
  });
  it('desafio é de uso único (replay falha)', async () => {
    const t = await build();
    await t.uc.execute(
      { link_challenge_id: t.link.id, code: '123456' },
      { now: NOW },
    );
    await expect(
      t.uc.execute(
        { link_challenge_id: t.link.id, code: '123456' },
        { now: NOW },
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
  it('desafio expirado falha antes de olhar o código', async () => {
    const t = await build();
    await expect(
      t.uc.execute(
        { link_challenge_id: t.link.id, code: '123456' },
        { now: new Date(NOW.getTime() + 3_600_000) },
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(t.mail.validateCode).not.toHaveBeenCalled();
  });
  it('duas confirmações concorrentes: só uma vence', async () => {
    const t = await build();
    const results = await Promise.allSettled([
      t.uc.execute(
        { link_challenge_id: t.link.id, code: '123456' },
        { now: NOW },
      ),
      t.uc.execute(
        { link_challenge_id: t.link.id, code: '123456' },
        { now: NOW },
      ),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  });
  it('identidade já ligada a outro cadastro vira 409', async () => {
    const t = await build();
    const other = t.accounts.seedUser({ email: 'outra@exemplo.com' });
    t.accounts.users
      .get(other.userId)!
      .identities.push({ provider: 'google', subject: 'g-sub-1' });
    await expect(
      t.uc.execute(
        { link_challenge_id: t.link.id, code: '123456' },
        { now: NOW },
      ),
    ).rejects.toBeInstanceOf(ConflictException);
  });
});
