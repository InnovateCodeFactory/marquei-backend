import { PrismaService } from '@app/shared';
import { Injectable } from '@nestjs/common';
import { Prisma, SocialProvider } from '@prisma/client';
import { randomBytes } from 'crypto';
import {
  EmailAlreadyUsedError,
  IdentityAlreadyExistsError,
  IdentityTakenError,
  SocialAccountRepository,
} from '../ports';
import {
  LinkChallengeRecord,
  SocialAccount,
  SocialProviderName,
} from '../social.types';
import { HashingService } from '@app/shared/services';

const toDb = (p: SocialProviderName): SocialProvider =>
  p === 'google' ? 'GOOGLE' : 'APPLE';
const fromDb = (p: SocialProvider): SocialProviderName =>
  p === 'GOOGLE' ? 'google' : 'apple';

const accountSelect = {
  id: true,
  name: true,
  email: true,
  push_token: true,
  personId: true,
  person: {
    select: {
      phone: true,
      profile_image: true,
      preferred_content_genre: true,
    },
  },
} satisfies Prisma.UserSelect;

type AccountRow = Prisma.UserGetPayload<{ select: typeof accountSelect }>;

const toAccount = (u: AccountRow, created = false): SocialAccount => ({
  userId: u.id,
  personId: u.personId,
  name: u.name,
  email: u.email,
  phone: u.person?.phone ?? null,
  profileImageKey: u.person?.profile_image ?? null,
  hasPushToken: !!u.push_token,
  preferredContentGenre: u.person?.preferred_content_genre ?? null,
  created,
});

const isUniqueViolation = (e: unknown) =>
  e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002';

@Injectable()
export class PrismaSocialAccountRepository extends SocialAccountRepository {
  constructor(
    private readonly prisma: PrismaService,
    private readonly hashing: HashingService,
  ) {
    super();
  }

  async findByIdentity(provider: SocialProviderName, subject: string) {
    const row = await this.prisma.userIdentity.findUnique({
      where: {
        uq_identity_provider_subject: {
          provider: toDb(provider),
          provider_subject: subject,
        },
      },
      select: { user: { select: { ...accountSelect, user_type: true } } },
    });
    if (!row || row.user.user_type !== 'CUSTOMER') return null;
    return toAccount(row.user);
  }

  async findCustomerByEmail(email: string) {
    const user = await this.prisma.user.findFirst({
      where: { email, user_type: 'CUSTOMER' },
      select: accountSelect,
    });
    return user ? toAccount(user) : null;
  }

  async loadAccount(userId: string) {
    const user = await this.prisma.user.findFirst({
      where: { id: userId, user_type: 'CUSTOMER' },
      select: accountSelect,
    });
    return user ? toAccount(user) : null;
  }

  async hasIdentity(userId: string) {
    return (await this.prisma.userIdentity.count({ where: { userId } })) > 0;
  }

  async createAccount(input: {
    provider: SocialProviderName;
    subject: string;
    email: string;
    name: string;
    deviceToken?: string;
    claimEmailOnPerson: boolean;
  }): Promise<SocialAccount> {
    // senha aleatória: a conta social não entra por e-mail e senha até a pessoa
    // definir uma pelo "esqueci a senha"
    const passwordHash = await this.hashing.hash(
      randomBytes(48).toString('base64url'),
    );
    try {
      return await this.prisma.$transaction(async (tx) => {
        // Person: reaproveita a do e-mail só se o provedor confirmou o e-mail e
        // ela ainda não tem usuário (cliente cadastrado por um profissional).
        let personId: string | null = null;
        if (input.claimEmailOnPerson) {
          const byEmail = await tx.person.findUnique({
            where: { email: input.email },
            select: { id: true, user: { select: { id: true } } },
          });
          if (byEmail && !byEmail.user) personId = byEmail.id;
        }
        const emailTakenByPerson =
          input.claimEmailOnPerson && !personId
            ? await tx.person.findUnique({
                where: { email: input.email },
                select: { id: true },
              })
            : null;
        if (!personId) {
          personId = (
            await tx.person.create({
              data: {
                name: input.name,
                email:
                  input.claimEmailOnPerson && !emailTakenByPerson
                    ? input.email
                    : null,
              },
              select: { id: true },
            })
          ).id;
        }

        const user = await tx.user.create({
          data: {
            name: input.name,
            email: input.email,
            password: passwordHash,
            user_type: 'CUSTOMER',
            person: { connect: { id: personId } },
            identities: {
              create: {
                provider: toDb(input.provider),
                provider_subject: input.subject,
                email: input.email,
              },
            },
          },
          select: accountSelect,
        });

        if (input.deviceToken) {
          const guest = await tx.guest.findUnique({
            where: { device_token: input.deviceToken },
            select: { id: true, userId: true },
          });
          if (guest && !guest.userId) {
            await tx.guest.update({
              where: { device_token: input.deviceToken },
              data: { user: { connect: { id: user.id } } },
            });
          }
        }
        return toAccount(user, true);
      });
    } catch (e) {
      if (isUniqueViolation(e)) {
        const target = String(
          (e as Prisma.PrismaClientKnownRequestError).meta?.target ?? '',
        );
        if (target.includes('provider')) throw new IdentityAlreadyExistsError();
        throw new EmailAlreadyUsedError();
      }
      throw e;
    }
  }

  async addIdentity(input: {
    userId: string;
    provider: SocialProviderName;
    subject: string;
    email: string | null;
  }): Promise<void> {
    try {
      await this.prisma.userIdentity.create({
        data: {
          userId: input.userId,
          provider: toDb(input.provider),
          provider_subject: input.subject,
          email: input.email,
        },
      });
    } catch (e) {
      if (!isUniqueViolation(e)) throw e;
      const existing = await this.prisma.userIdentity.findUnique({
        where: {
          uq_identity_provider_subject: {
            provider: toDb(input.provider),
            provider_subject: input.subject,
          },
        },
        select: { userId: true },
      });
      // mesma identidade já ligada a este usuário: idempotente
      if (existing?.userId === input.userId) return;
      throw new IdentityTakenError();
    }
  }

  async createLinkChallenge(input: {
    userId: string;
    provider: SocialProviderName;
    subject: string;
    email: string;
    expiresAt: Date;
  }) {
    const row = await this.prisma.socialLinkChallenge.create({
      data: {
        userId: input.userId,
        provider: toDb(input.provider),
        provider_subject: input.subject,
        email: input.email,
        expires_at: input.expiresAt,
      },
      select: { id: true },
    });
    return { id: row.id };
  }

  private toLink(r: {
    id: string;
    userId: string;
    provider: SocialProvider;
    provider_subject: string;
    email: string;
    expires_at: Date;
  }): LinkChallengeRecord {
    return {
      id: r.id,
      userId: r.userId,
      provider: fromDb(r.provider),
      providerSubject: r.provider_subject,
      email: r.email,
      expiresAt: r.expires_at,
    };
  }

  async findOpenLinkChallenge(id: string, now: Date) {
    const row = await this.prisma.socialLinkChallenge.findFirst({
      where: { id, used_at: null, expires_at: { gt: now } },
    });
    return row ? this.toLink(row) : null;
  }

  async claimLinkChallenge(id: string, now: Date) {
    const claimed = await this.prisma.socialLinkChallenge.updateMany({
      where: { id, used_at: null, expires_at: { gt: now } },
      data: { used_at: now },
    });
    if (claimed.count !== 1) return null;
    const row = await this.prisma.socialLinkChallenge.findUnique({
      where: { id },
    });
    return row ? this.toLink(row) : null;
  }
}
