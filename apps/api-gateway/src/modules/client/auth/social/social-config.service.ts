import { EnvSchemaType } from '@app/shared/environment';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SocialPlatform, SocialProviderName } from './social.types';

export interface SocialEnv {
  GOOGLE_LOGIN_IOS_CLIENT_ID?: string;
  GOOGLE_LOGIN_WEB_CLIENT_ID?: string;
  GOOGLE_LOGIN_WEB_CLIENT_SECRET?: string;
  GOOGLE_LOGIN_ANDROID_REDIRECT_URI?: string;
  GOOGLE_LOGIN_WEB_REDIRECT_URIS?: string;
  APPLE_LOGIN_AUDIENCES?: string;
  APPLE_TEAM_ID?: string;
  APPLE_SIGNIN_KEY_ID?: string;
  APPLE_SIGNIN_PRIVATE_KEY?: string;
}

const GOOGLE_CLIENT_ID_RE = /^[0-9]+-[a-z0-9]+\.apps\.googleusercontent\.com$/i;
const csv = (v?: string) =>
  (v ?? '')
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean);

export interface GoogleLoginTarget {
  clientId: string;
  /** Só o client web tem segredo; o client iOS troca o código com PKCE puro. */
  clientSecret: string | null;
  redirectUris: string[];
}

/**
 * Lê e valida a configuração do login social. Sem nada configurado, o provedor
 * fica desligado. Configuração pela metade falha no boot, para não subir um
 * backend que aceita login social com allowlist furada.
 */
@Injectable()
export class SocialConfigService {
  private readonly google: Partial<Record<SocialPlatform, GoogleLoginTarget>> =
    {};
  private appleAudiences: string[] = [];
  private appleTeamId = '';
  private appleKeyId = '';
  private applePrivateKey = '';

  constructor(config: ConfigService<EnvSchemaType>) {
    this.init(
      (k) => config.get(k as keyof EnvSchemaType) as string | undefined,
    );
  }

  private init(read: (k: keyof SocialEnv) => string | undefined) {
    const iosId = (read('GOOGLE_LOGIN_IOS_CLIENT_ID') ?? '').trim();
    const webId = (read('GOOGLE_LOGIN_WEB_CLIENT_ID') ?? '').trim();
    const webSecret = (read('GOOGLE_LOGIN_WEB_CLIENT_SECRET') ?? '').trim();
    const androidRedirect = (
      read('GOOGLE_LOGIN_ANDROID_REDIRECT_URI') ?? ''
    ).trim();
    const webRedirects = csv(read('GOOGLE_LOGIN_WEB_REDIRECT_URIS'));

    for (const [name, id] of [
      ['GOOGLE_LOGIN_IOS_CLIENT_ID', iosId],
      ['GOOGLE_LOGIN_WEB_CLIENT_ID', webId],
    ] as const) {
      if (id && !GOOGLE_CLIENT_ID_RE.test(id)) {
        throw new Error(`${name} não parece um client ID do Google`);
      }
    }
    if (iosId) {
      const scheme = `${iosId.replace(/\.apps\.googleusercontent\.com$/i, '')}`;
      this.google.ios = {
        clientId: iosId,
        clientSecret: null,
        redirectUris: [`com.googleusercontent.apps.${scheme}:/oauthredirect`],
      };
    }
    if (webId) {
      if (!webSecret) {
        throw new Error(
          'GOOGLE_LOGIN_WEB_CLIENT_ID exige GOOGLE_LOGIN_WEB_CLIENT_SECRET',
        );
      }
      for (const uri of [androidRedirect, ...webRedirects].filter(Boolean)) {
        if (
          !/^https:\/\//.test(uri) &&
          !/^http:\/\/localhost(:\d+)?\//.test(uri)
        ) {
          throw new Error(`Redirect do login Google inválido: ${uri}`);
        }
      }
      if (androidRedirect) {
        this.google.android = {
          clientId: webId,
          clientSecret: webSecret,
          redirectUris: [androidRedirect],
        };
      }
      if (webRedirects.length) {
        this.google.web = {
          clientId: webId,
          clientSecret: webSecret,
          redirectUris: webRedirects,
        };
      }
    } else if (webSecret || androidRedirect || webRedirects.length) {
      throw new Error(
        'Login Google (web/Android) configurado sem GOOGLE_LOGIN_WEB_CLIENT_ID',
      );
    }

    this.appleAudiences = csv(read('APPLE_LOGIN_AUDIENCES'));
    this.appleTeamId = (read('APPLE_TEAM_ID') ?? '').trim();
    this.appleKeyId = (read('APPLE_SIGNIN_KEY_ID') ?? '').trim();
    this.applePrivateKey = (read('APPLE_SIGNIN_PRIVATE_KEY') ?? '')
      .replace(/\\n/g, '\n')
      .trim();
    const appleRevoke = [
      this.appleTeamId,
      this.appleKeyId,
      this.applePrivateKey,
    ].filter(Boolean).length;
    if (appleRevoke !== 0 && appleRevoke !== 3) {
      throw new Error(
        'Revogação Apple exige APPLE_TEAM_ID, APPLE_SIGNIN_KEY_ID e APPLE_SIGNIN_PRIVATE_KEY juntos',
      );
    }
    if (appleRevoke === 3 && this.appleAudiences.length === 0) {
      throw new Error('Revogação Apple exige APPLE_LOGIN_AUDIENCES');
    }
  }

  isEnabled(provider: SocialProviderName): boolean {
    return provider === 'google'
      ? Object.keys(this.google).length > 0
      : this.appleAudiences.length > 0;
  }

  /** Plataformas em que o provedor está configurado. */
  platformsFor(provider: SocialProviderName): SocialPlatform[] {
    if (provider === 'apple') {
      return this.appleAudiences.length ? ['ios'] : [];
    }
    return Object.keys(this.google) as SocialPlatform[];
  }

  googleTarget(platform: SocialPlatform): GoogleLoginTarget | null {
    return this.google[platform] ?? null;
  }

  /** Apple v1 só no iOS nativo; o audience é o primeiro (bundle id do app). */
  appleAudience(): string | null {
    return this.appleAudiences[0] ?? null;
  }

  appleSigning() {
    return {
      teamId: this.appleTeamId,
      keyId: this.appleKeyId,
      privateKey: this.applePrivateKey,
      clientId: this.appleAudiences[0] ?? '',
    };
  }
}
