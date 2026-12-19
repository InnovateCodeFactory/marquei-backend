import { SocialConfigService } from './social-config.service';

const cfg = (env: Record<string, string | undefined>) =>
  new SocialConfigService({ get: (k: string) => env[k] } as any);
const IOS = '123456-abcdef.apps.googleusercontent.com';
const WEB = '654321-fedcba.apps.googleusercontent.com';

describe('SocialConfigService', () => {
  it('sem nada configurado, tudo desligado e o boot não falha', () => {
    const c = cfg({});
    expect(c.isEnabled('google')).toBe(false);
    expect(c.isEnabled('apple')).toBe(false);
    expect(c.platformsFor('google')).toEqual([]);
  });
  it('iOS deriva o redirect do esquema invertido do client ID', () => {
    const c = cfg({ GOOGLE_LOGIN_IOS_CLIENT_ID: IOS });
    expect(c.googleTarget('ios')).toMatchObject({
      clientId: IOS,
      clientSecret: null,
      redirectUris: ['com.googleusercontent.apps.123456-abcdef:/oauthredirect'],
    });
    expect(c.googleTarget('web')).toBeNull();
  });
  it('web e Android usam o client web, com segredo', () => {
    const c = cfg({
      GOOGLE_LOGIN_WEB_CLIENT_ID: WEB,
      GOOGLE_LOGIN_WEB_CLIENT_SECRET: 'segredo',
      GOOGLE_LOGIN_ANDROID_REDIRECT_URI:
        'https://app.marquei.app.br/oauth/google',
      GOOGLE_LOGIN_WEB_REDIRECT_URIS:
        'https://app.marquei.app.br/auth/google, http://localhost:8099/auth/google',
    });
    expect(c.platformsFor('google').sort()).toEqual(['android', 'web']);
    expect(c.googleTarget('web')?.redirectUris).toHaveLength(2);
  });
  it('meia configuração derruba o boot', () => {
    expect(() => cfg({ GOOGLE_LOGIN_WEB_CLIENT_ID: WEB })).toThrow(/SECRET/);
    expect(() => cfg({ GOOGLE_LOGIN_WEB_CLIENT_SECRET: 'x' })).toThrow(
      /WEB_CLIENT_ID/,
    );
    expect(() => cfg({ GOOGLE_LOGIN_IOS_CLIENT_ID: 'invalido' })).toThrow(
      /client ID/,
    );
    expect(() => cfg({ APPLE_TEAM_ID: 'T' })).toThrow(/juntos/);
    expect(() =>
      cfg({
        APPLE_TEAM_ID: 'T',
        APPLE_SIGNIN_KEY_ID: 'K',
        APPLE_SIGNIN_PRIVATE_KEY: 'P',
      }),
    ).toThrow(/AUDIENCES/);
  });
  it('redirect http só vale em localhost', () => {
    expect(() =>
      cfg({
        GOOGLE_LOGIN_WEB_CLIENT_ID: WEB,
        GOOGLE_LOGIN_WEB_CLIENT_SECRET: 's',
        GOOGLE_LOGIN_WEB_REDIRECT_URIS: 'http://evil.example/cb',
      }),
    ).toThrow(/inválido/);
  });
  it('Apple v1 só no iOS', () => {
    const c = cfg({
      APPLE_LOGIN_AUDIENCES: 'com.innovatecode.marqueiclientes',
    });
    expect(c.platformsFor('apple')).toEqual(['ios']);
    expect(c.appleAudience()).toBe('com.innovatecode.marqueiclientes');
  });
});
