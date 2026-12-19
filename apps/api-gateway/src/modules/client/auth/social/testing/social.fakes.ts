import {
  AppleIdTokenVerifier,
  EmailAlreadyUsedError,
  GoogleCodeExchanger,
  GoogleIdTokenVerifier,
  IdentityAlreadyExistsError,
  IdentityTakenError,
  SocialAccountRepository,
  SocialChallengeStore,
  SocialRateLimiter,
} from '../ports';
import {
  LinkChallengeRecord,
  SocialAccount,
  SocialChallenge,
  SocialProviderName,
  VerifiedSocialIdentity,
} from '../social.types';

export class FakeChallengeStore extends SocialChallengeStore {
  items = new Map<string, SocialChallenge>();
  async save(c: SocialChallenge) {
    this.items.set(c.id, c);
  }
  async consume(id: string) {
    const c = this.items.get(id) ?? null;
    this.items.delete(id);
    return c;
  }
}

export class FakeRateLimiter extends SocialRateLimiter {
  counts = new Map<string, number>();
  async allow(key: string, limit: number) {
    const n = (this.counts.get(key) ?? 0) + 1;
    this.counts.set(key, n);
    return n <= limit;
  }
}

export class FakeGoogleExchanger extends GoogleCodeExchanger {
  calls: any[] = [];
  async exchange(input: any) {
    this.calls.push(input);
    return { idToken: `idtoken-for-${input.code}` };
  }
}

export class FakeGoogleVerifier extends GoogleIdTokenVerifier {
  identity: VerifiedSocialIdentity = {
    provider: 'google',
    subject: 'g-sub-1',
    email: 'ana@exemplo.com',
    emailVerified: true,
    isPrivateEmail: false,
    name: 'Ana Souza',
  };
  seen: any[] = [];
  async verify(input: any) {
    this.seen.push(input);
    return this.identity;
  }
}

export class FakeAppleVerifier extends AppleIdTokenVerifier {
  identity: VerifiedSocialIdentity = {
    provider: 'apple',
    subject: 'a-sub-1',
    email: 'abc123@privaterelay.appleid.com',
    emailVerified: true,
    isPrivateEmail: true,
    name: null,
  };
  async verify() {
    return this.identity;
  }
}

interface FakeUser {
  account: SocialAccount;
  identities: Array<{ provider: SocialProviderName; subject: string }>;
}

export class InMemorySocialAccountRepository extends SocialAccountRepository {
  users = new Map<string, FakeUser>();
  links = new Map<string, LinkChallengeRecord & { usedAt: Date | null }>();
  private seq = 0;
  /** Simula a corrida: o próximo createAccount perde para outra chamada. */
  failNextCreateWith: Error | null = null;
  /** Roda quando a corrida simulada acontece (a outra chamada "vence" aqui). */
  onRace: (() => void) | null = null;
  lastCreateInput: any = null;

  seedUser(input: Partial<SocialAccount> & { email: string }): SocialAccount {
    const account: SocialAccount = {
      userId: `u${++this.seq}`,
      personId: `p${this.seq}`,
      name: 'Existente',
      phone: '61999999999',
      profileImageKey: null,
      hasPushToken: false,
      preferredContentGenre: null,
      ...input,
    };
    this.users.set(account.userId, { account, identities: [] });
    return account;
  }

  async findByIdentity(provider: SocialProviderName, subject: string) {
    for (const u of this.users.values()) {
      if (
        u.identities.some(
          (i) => i.provider === provider && i.subject === subject,
        )
      ) {
        return u.account;
      }
    }
    return null;
  }

  async findCustomerByEmail(email: string) {
    for (const u of this.users.values()) {
      if (u.account.email === email) return u.account;
    }
    return null;
  }

  async loadAccount(userId: string) {
    return this.users.get(userId)?.account ?? null;
  }

  async hasIdentity(userId: string) {
    return (this.users.get(userId)?.identities.length ?? 0) > 0;
  }

  async createAccount(input: {
    provider: SocialProviderName;
    subject: string;
    email: string;
    name: string;
    claimEmailOnPerson: boolean;
  }) {
    this.lastCreateInput = input;
    if (this.failNextCreateWith) {
      const err = this.failNextCreateWith;
      this.failNextCreateWith = null;
      this.onRace?.();
      throw err;
    }
    if (await this.findByIdentity(input.provider, input.subject)) {
      throw new IdentityAlreadyExistsError();
    }
    if (await this.findCustomerByEmail(input.email)) {
      throw new EmailAlreadyUsedError();
    }
    const account = this.seedUser({
      email: input.email,
      name: input.name,
      phone: null,
    });
    this.users.get(account.userId)!.identities.push({
      provider: input.provider,
      subject: input.subject,
    });
    return { ...account, created: true };
  }

  async addIdentity(input: {
    userId: string;
    provider: SocialProviderName;
    subject: string;
  }) {
    const owner = await this.findByIdentity(input.provider, input.subject);
    if (owner && owner.userId !== input.userId) throw new IdentityTakenError();
    const user = this.users.get(input.userId)!;
    if (user.identities.some((i) => i.provider === input.provider)) {
      if (owner?.userId === input.userId) return;
      throw new IdentityTakenError();
    }
    user.identities.push({ provider: input.provider, subject: input.subject });
  }

  async createLinkChallenge(input: {
    userId: string;
    provider: SocialProviderName;
    subject: string;
    email: string;
    expiresAt: Date;
  }) {
    const id = `link-${++this.seq}-padding`;
    this.links.set(id, {
      id,
      userId: input.userId,
      provider: input.provider,
      providerSubject: input.subject,
      email: input.email,
      expiresAt: input.expiresAt,
      usedAt: null,
    });
    return { id };
  }

  async findOpenLinkChallenge(id: string, now: Date) {
    const l = this.links.get(id);
    return l && !l.usedAt && l.expiresAt > now ? l : null;
  }

  async claimLinkChallenge(id: string, now: Date) {
    const l = this.links.get(id);
    if (!l || l.usedAt || l.expiresAt <= now) return null;
    l.usedAt = now;
    return l;
  }
}
