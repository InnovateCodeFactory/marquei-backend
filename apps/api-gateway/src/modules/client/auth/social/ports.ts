import {
  LinkChallengeRecord,
  SocialAccount,
  SocialChallenge,
  SocialProviderName,
  VerifiedSocialIdentity,
} from './social.types';

/** Guarda o desafio em armazenamento rápido (Redis), com TTL e consumo atômico. */
export abstract class SocialChallengeStore {
  abstract save(challenge: SocialChallenge, ttlSeconds: number): Promise<void>;
  /** Devolve o desafio e o apaga na mesma operação. Null se não existe ou expirou. */
  abstract consume(id: string): Promise<SocialChallenge | null>;
}

/** Limite por chave (IP, e-mail com hash). Retorna true se ainda há folga. */
export abstract class SocialRateLimiter {
  abstract allow(
    key: string,
    limit: number,
    windowSeconds: number,
  ): Promise<boolean>;
}

export abstract class GoogleCodeExchanger {
  abstract exchange(input: {
    code: string;
    codeVerifier: string;
    clientId: string;
    redirectUri: string;
  }): Promise<{ idToken: string }>;
}

export abstract class GoogleIdTokenVerifier {
  abstract verify(input: {
    idToken: string;
    clientId: string;
    nonce: string;
    now: Date;
  }): Promise<VerifiedSocialIdentity>;
}

export abstract class AppleIdTokenVerifier {
  abstract verify(input: {
    identityToken: string;
    audience: string;
    nonce: string;
    now: Date;
  }): Promise<VerifiedSocialIdentity>;
}

/** Revoga o acesso do app à conta Apple (exigido na exclusão de conta). */
export abstract class AppleTokenRevoker {
  abstract isConfigured(): boolean;
  abstract revokeByAuthorizationCode(input: {
    authorizationCode: string;
  }): Promise<void>;
}

export class IdentityAlreadyExistsError extends Error {}
export class IdentityTakenError extends Error {}
export class EmailAlreadyUsedError extends Error {}

/** Tudo que o login social lê e grava no banco. Adaptador Prisma e fake em memória. */
export abstract class SocialAccountRepository {
  abstract findByIdentity(
    provider: SocialProviderName,
    subject: string,
  ): Promise<SocialAccount | null>;

  abstract findCustomerByEmail(email: string): Promise<SocialAccount | null>;

  /** Cria Person (ou reaproveita a do e-mail), User e identidade na mesma transação. */
  abstract createAccount(input: {
    provider: SocialProviderName;
    subject: string;
    email: string;
    name: string;
    deviceToken?: string;
    /** False para e-mail relay: a Person não fica com esse e-mail. */
    claimEmailOnPerson: boolean;
  }): Promise<SocialAccount>;

  abstract addIdentity(input: {
    userId: string;
    provider: SocialProviderName;
    subject: string;
    email: string | null;
  }): Promise<void>;

  abstract createLinkChallenge(input: {
    userId: string;
    provider: SocialProviderName;
    subject: string;
    email: string;
    expiresAt: Date;
  }): Promise<{ id: string }>;

  /** Marca como usado só se ainda não foi usado nem expirou. Null se perdeu a corrida. */
  abstract claimLinkChallenge(
    id: string,
    now: Date,
  ): Promise<LinkChallengeRecord | null>;

  abstract findOpenLinkChallenge(
    id: string,
    now: Date,
  ): Promise<LinkChallengeRecord | null>;

  abstract loadAccount(userId: string): Promise<SocialAccount | null>;

  abstract hasIdentity(userId: string): Promise<boolean>;
}

export class PhoneInUseError extends Error {}
export class PhoneMergeBlockedError extends Error {}

/** Telefone da conta de cliente: leitura do dono e gravação (com fusão de Person). */
export abstract class CustomerPhoneRepository {
  abstract findPhoneOwner(
    phone: string,
  ): Promise<{ personId: string; hasUser: boolean } | null>;

  /**
   * Grava o telefone na Person do usuário. Se o telefone já é de uma Person sem
   * usuário (cliente cadastrado por profissional), o usuário passa a apontar
   * para ela e a Person vazia criada pelo login social é removida.
   * Devolve o personId final.
   */
  abstract attachPhone(input: {
    userId: string;
    phone: string;
  }): Promise<{ personId: string }>;
}
