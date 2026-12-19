export type SocialProviderName = 'google' | 'apple';
export type SocialPlatform = 'ios' | 'android' | 'web';

export const SOCIAL_PROVIDERS: readonly SocialProviderName[] = [
  'google',
  'apple',
];
export const SOCIAL_PLATFORMS: readonly SocialPlatform[] = [
  'ios',
  'android',
  'web',
];

/** Desafio emitido pelo servidor antes de abrir o provedor. Uso unico. */
export interface SocialChallenge {
  id: string;
  provider: SocialProviderName;
  platform: SocialPlatform;
  /** client ID (Google) ou audience (Apple) que o token precisa trazer. */
  clientId: string;
  /** Só Google: redirect usado na troca do código. */
  redirectUri: string | null;
  nonce: string;
  state: string;
}

/** Identidade já validada pelo provedor (assinatura, iss, aud, exp, nonce). */
export interface VerifiedSocialIdentity {
  provider: SocialProviderName;
  subject: string;
  email: string | null;
  emailVerified: boolean;
  /** Apple "Hide My Email": o endereço é um relay, não casa com conta existente. */
  isPrivateEmail: boolean;
  name: string | null;
}

/** Visão mínima da conta de cliente que o login social precisa. */
export interface SocialAccount {
  userId: string;
  personId: string | null;
  name: string;
  email: string;
  phone: string | null;
  profileImageKey: string | null;
  hasPushToken: boolean;
  preferredContentGenre: string | null;
  /** True quando a conta acabou de ser criada nesta chamada. */
  created?: boolean;
}

export interface LinkChallengeRecord {
  id: string;
  userId: string;
  provider: SocialProviderName;
  providerSubject: string;
  email: string;
  expiresAt: Date;
}

/** Códigos estáveis para o app decidir a tela, além da mensagem. */
export const SOCIAL_ERROR_CODES = {
  PHONE_REQUIRED: 'PHONE_REQUIRED',
  SOCIAL_DISABLED: 'SOCIAL_LOGIN_DISABLED',
} as const;
