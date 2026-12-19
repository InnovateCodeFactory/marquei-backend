import { BadRequestException } from '@nestjs/common';
import { SocialConfigService } from '../social-config.service';
import { FakeChallengeStore, FakeRateLimiter } from '../testing/social.fakes';
import { CreateSocialChallengeUseCase } from './create-social-challenge.use-case';

const env: Record<string, string> = {
  GOOGLE_LOGIN_IOS_CLIENT_ID: '123456-abcdef.apps.googleusercontent.com',
  GOOGLE_LOGIN_WEB_CLIENT_ID: '654321-fedcba.apps.googleusercontent.com',
  GOOGLE_LOGIN_WEB_CLIENT_SECRET: 'segredo',
  GOOGLE_LOGIN_ANDROID_REDIRECT_URI: 'https://app.marquei.app.br/oauth/google',
  GOOGLE_LOGIN_WEB_REDIRECT_URIS: 'https://app.marquei.app.br/auth/google',
  APPLE_LOGIN_AUDIENCES: 'com.innovatecode.marqueiclientes',
};
const build = () => {
  const store = new FakeChallengeStore();
  const limiter = new FakeRateLimiter();
  const uc = new CreateSocialChallengeUseCase(
    new SocialConfigService({ get: (k: string) => env[k] } as any),
    store,
    limiter,
  );
  return { store, limiter, uc };
};

describe('CreateSocialChallengeUseCase', () => {
  it('Google iOS: grava client ID e redirect do servidor, com nonce e state aleatórios', async () => {
    const { uc, store } = build();
    const res = await uc.execute(
      {
        provider: 'google',
        platform: 'ios',
        redirect_uri: 'com.googleusercontent.apps.123456-abcdef:/oauthredirect',
      },
      { ip: '1.1.1.1' },
    );
    const saved = store.items.get(res.challenge_id)!;
    expect(saved).toMatchObject({
      provider: 'google',
      platform: 'ios',
      clientId: env.GOOGLE_LOGIN_IOS_CLIENT_ID,
    });
    expect(res.nonce).toBe(saved.nonce);
    expect(res.nonce.length).toBeGreaterThanOrEqual(32);
    expect(res.state).not.toBe(res.nonce);
  });
  it('redirect fora da allowlist é recusado', async () => {
    const { uc } = build();
    await expect(
      uc.execute(
        {
          provider: 'google',
          platform: 'web',
          redirect_uri: 'https://evil.example/cb',
        },
        {},
      ),
    ).rejects.toThrow(/retorno não permitido/);
    // redirect do Android não serve para a web
    await expect(
      uc.execute(
        {
          provider: 'google',
          platform: 'web',
          redirect_uri: 'https://app.marquei.app.br/oauth/google',
        },
        {},
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
  it('Apple só no iOS e usa o audience do servidor', async () => {
    const { uc, store } = build();
    const res = await uc.execute({ provider: 'apple', platform: 'ios' }, {});
    expect(store.items.get(res.challenge_id)).toMatchObject({
      clientId: 'com.innovatecode.marqueiclientes',
      redirectUri: null,
    });
    await expect(
      uc.execute({ provider: 'apple', platform: 'android' }, {}),
    ).rejects.toThrow(/não está disponível/);
  });
  it('limite por IP', async () => {
    const { uc } = build();
    for (let i = 0; i < 30; i++)
      await uc.execute(
        { provider: 'apple', platform: 'ios' },
        { ip: '2.2.2.2' },
      );
    await expect(
      uc.execute({ provider: 'apple', platform: 'ios' }, { ip: '2.2.2.2' }),
    ).rejects.toThrow(/Muitas tentativas/);
  });
});
