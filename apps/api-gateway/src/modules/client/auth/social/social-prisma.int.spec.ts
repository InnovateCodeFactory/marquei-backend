/**
 * Integração dos adaptadores Prisma contra um Postgres DESCARTÁVEL.
 * Só roda com SOCIAL_INT_DATABASE_URL apontando para um banco criado para o teste
 * (as migrations já aplicadas). Nunca aponte para marquei-dev nem produção.
 */
import { HashingService } from '@app/shared/services';
import { randomBytes } from 'crypto';
import { PrismaAccountDeletionRepository } from '../../profile/account-deletion/prisma-account-deletion.repository';
import { PrismaCustomerPhoneRepository } from './adapters/prisma-customer-phone.repository';
import { PrismaSocialAccountRepository } from './adapters/prisma-social-account.repository';
import {
  EmailAlreadyUsedError,
  IdentityAlreadyExistsError,
  IdentityTakenError,
  PhoneInUseError,
} from './ports';

const url = process.env.SOCIAL_INT_DATABASE_URL;
const suite = url ? describe : describe.skip;
const rid = () => randomBytes(6).toString('hex');

suite('adaptadores Prisma do login social (banco descartável)', () => {
  let prisma: any;
  let accounts: PrismaSocialAccountRepository;
  let phones: PrismaCustomerPhoneRepository;
  let deletion: PrismaAccountDeletionRepository;

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    const { PrismaService } = await import('@app/shared');
    prisma = new PrismaService();
    accounts = new PrismaSocialAccountRepository(prisma, new HashingService());
    phones = new PrismaCustomerPhoneRepository(prisma);
    deletion = new PrismaAccountDeletionRepository(prisma);
  });
  afterAll(async () => {
    await prisma?.$disconnect();
  });

  const newAccount = (
    over: Partial<Parameters<typeof accounts.createAccount>[0]> = {},
  ) => {
    const id = rid();
    return {
      provider: 'google' as const,
      subject: `sub-${id}`,
      email: `u${id}@exemplo.com`,
      name: 'Ana Souza',
      claimEmailOnPerson: true,
      ...over,
    };
  };

  it('cria Person, User e identidade; relê pela identidade', async () => {
    const input = newAccount();
    const created = await accounts.createAccount(input);
    expect(created).toMatchObject({
      created: true,
      email: input.email,
      phone: null,
    });
    const found = await accounts.findByIdentity('google', input.subject);
    expect(found?.userId).toBe(created.userId);
    const user = await prisma.user.findUnique({
      where: { id: created.userId },
    });
    expect(user.user_type).toBe('CUSTOMER');
    // a senha é um hash aleatório, nunca a string vazia
    expect(user.password.length).toBeGreaterThan(20);
  });

  it('reaproveita a Person criada por profissional (mesmo e-mail, sem usuário)', async () => {
    const input = newAccount();
    const person = await prisma.person.create({
      data: {
        name: 'Cadastro do salão',
        email: input.email,
        phone: `119${Math.floor(10000000 + Math.random() * 89999999)}`,
      },
    });
    const created = await accounts.createAccount(input);
    expect(created.personId).toBe(person.id);
    expect(created.phone).toBe(person.phone);
  });

  it('e-mail relay: a Person não fica com o e-mail', async () => {
    const input = newAccount({ claimEmailOnPerson: false });
    const created = await accounts.createAccount(input);
    const person = await prisma.person.findUnique({
      where: { id: created.personId },
    });
    expect(person.email).toBeNull();
  });

  it('mesma identidade ou mesmo e-mail de novo dá erro tipado', async () => {
    const input = newAccount();
    await accounts.createAccount(input);
    // o e-mail unique do User dispara antes do unique da identidade
    await expect(accounts.createAccount(input)).rejects.toBeInstanceOf(
      EmailAlreadyUsedError,
    );
    await expect(
      accounts.createAccount({ ...input, subject: `outro-${rid()}` }),
    ).rejects.toBeInstanceOf(EmailAlreadyUsedError);
  });

  it('duas criações concorrentes da mesma identidade: uma vence, nada fica pela metade', async () => {
    const input = newAccount();
    const results = await Promise.allSettled([
      accounts.createAccount(input),
      accounts.createAccount(input),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const lost = results.find(
      (r) => r.status === 'rejected',
    ) as PromiseRejectedResult;
    expect(
      lost.reason instanceof IdentityAlreadyExistsError ||
        lost.reason instanceof EmailAlreadyUsedError,
    ).toBe(true);
    expect(await prisma.person.count({ where: { email: input.email } })).toBe(
      1,
    );
    expect(
      await prisma.userIdentity.count({
        where: { provider_subject: input.subject },
      }),
    ).toBe(1);
  });

  it('vínculo: desafio de uso único e identidade única por provedor', async () => {
    const owner = await accounts.createAccount(
      newAccount({ provider: 'apple' }),
    );
    const link = await accounts.createLinkChallenge({
      userId: owner.userId,
      provider: 'google',
      subject: `g-${rid()}`,
      email: owner.email,
      expiresAt: new Date(Date.now() + 600_000),
    });
    const claims = await Promise.all([
      accounts.claimLinkChallenge(link.id, new Date()),
      accounts.claimLinkChallenge(link.id, new Date()),
    ]);
    expect(claims.filter(Boolean)).toHaveLength(1);
    expect(
      await accounts.findOpenLinkChallenge(link.id, new Date()),
    ).toBeNull();
    // expirado não abre
    const old = await accounts.createLinkChallenge({
      userId: owner.userId,
      provider: 'google',
      subject: `g-${rid()}`,
      email: owner.email,
      expiresAt: new Date(Date.now() - 1000),
    });
    expect(await accounts.findOpenLinkChallenge(old.id, new Date())).toBeNull();

    const subject = `g-${rid()}`;
    await accounts.addIdentity({
      userId: owner.userId,
      provider: 'google',
      subject,
      email: owner.email,
    });
    await accounts.addIdentity({
      userId: owner.userId,
      provider: 'google',
      subject,
      email: owner.email,
    }); // idempotente
    const other = await accounts.createAccount(newAccount());
    await expect(
      accounts.addIdentity({
        userId: other.userId,
        provider: 'google',
        subject,
        email: null,
      }),
    ).rejects.toBeInstanceOf(IdentityTakenError);
  });

  it('telefone: grava na própria Person, funde com Person do salão e recusa telefone de outra conta', async () => {
    const phone = `11${9}${Math.floor(10000000 + Math.random() * 89999999)}`;
    const a = await accounts.createAccount(newAccount());
    expect(
      (await phones.attachPhone({ userId: a.userId, phone })).personId,
    ).toBe(a.personId);
    expect((await accounts.loadAccount(a.userId))?.phone).toBe(phone);

    // telefone de outra conta com usuário
    const b = await accounts.createAccount(newAccount());
    await expect(
      phones.attachPhone({ userId: b.userId, phone }),
    ).rejects.toBeInstanceOf(PhoneInUseError);

    // telefone de Person do salão (sem usuário): a conta passa a apontar para ela
    const salonPhone = `11${9}${Math.floor(10000000 + Math.random() * 89999999)}`;
    const salon = await prisma.person.create({
      data: { name: 'Cliente do salão', phone: salonPhone },
    });
    const c = await accounts.createAccount(newAccount());
    const merged = await phones.attachPhone({
      userId: c.userId,
      phone: salonPhone,
    });
    expect(merged.personId).toBe(salon.id);
    expect((await accounts.loadAccount(c.userId))?.personId).toBe(salon.id);
    expect(
      await prisma.person.findUnique({ where: { id: c.personId } }),
    ).toBeNull();
    // o e-mail do login social foi para a Person do salão
    expect(
      (await prisma.person.findUnique({ where: { id: salon.id } })).email,
    ).toBe(c.email);
  });

  it('duas contas confirmando o mesmo telefone de uma Person do salão: uma vence, a outra recebe PhoneInUseError', async () => {
    const salonPhone = `11${9}${Math.floor(10000000 + Math.random() * 89999999)}`;
    await prisma.person.create({
      data: { name: 'Cliente do salão', phone: salonPhone },
    });
    const a = await accounts.createAccount(newAccount());
    const b = await accounts.createAccount(newAccount());
    const results = await Promise.allSettled([
      phones.attachPhone({ userId: a.userId, phone: salonPhone }),
      phones.attachPhone({ userId: b.userId, phone: salonPhone }),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const lost = results.find(
      (r) => r.status === 'rejected',
    ) as PromiseRejectedResult;
    expect(lost.reason).toBeInstanceOf(PhoneInUseError);
  });

  it('anonimização: dado pessoal sai, linhas e unicidade ficam', async () => {
    const created = await accounts.createAccount(newAccount());
    await phones.attachPhone({
      userId: created.userId,
      phone: `11${9}${Math.floor(10000000 + Math.random() * 89999999)}`,
    });
    await prisma.person.update({
      where: { id: created.personId },
      data: {
        profile_image: `avatars/${created.userId}/a.png`,
        document_number: `cpf-${rid()}`,
      },
    });
    await prisma.uploadedMedia.create({
      data: {
        key: `avatars/${created.userId}/a.png`,
        source: 'CUSTOMER_AVATAR',
        userId: created.userId,
      },
    });
    await prisma.guest.create({
      data: {
        device_token: `dev-${rid()}`,
        device_info: {},
        push_token: 'ExponentPushToken[x]',
        userId: created.userId,
      },
    });
    await prisma.bugReports.create({
      data: { description: 'meu telefone é 61 9...', userId: created.userId },
    });
    await prisma.logs.create({
      data: {
        method: 'POST',
        endpoint: '/x',
        success: true,
        datetime: 'agora',
        user_id: created.userId,
        body: { phone: '6199...' },
      },
    });

    const result = await deletion.anonymize({
      userId: created.userId,
      personId: created.personId,
      passwordHash: 'hash-novo',
      now: new Date(),
    });
    expect(result.storageKeys).toEqual([`avatars/${created.userId}/a.png`]);

    const user = await prisma.user.findUnique({
      where: { id: created.userId },
      include: { identities: true },
    });
    expect(user).toMatchObject({
      name: 'Conta removida',
      email: `deleted+${created.userId}@deleted.invalid`,
      password: 'hash-novo',
      push_token: null,
    });
    expect(user.identities).toHaveLength(0);
    const person = await prisma.person.findUnique({
      where: { id: created.personId },
    });
    expect(person).toMatchObject({
      name: 'Cliente removido',
      email: null,
      phone: null,
      document_number: null,
      profile_image: null,
    });
    expect(
      await prisma.guest.count({ where: { userId: created.userId } }),
    ).toBe(0);
    expect(
      await prisma.bugReports.count({ where: { userId: created.userId } }),
    ).toBe(0);
    expect(
      await prisma.logs.count({ where: { user_id: created.userId } }),
    ).toBe(0);
    expect(
      await prisma.uploadedMedia.count({ where: { userId: created.userId } }),
    ).toBe(0);
    // o mesmo e-mail pode ser usado de novo em outro cadastro
    await expect(
      accounts.createAccount(
        newAccount({ email: created.email, subject: `novo-${rid()}` }),
      ),
    ).resolves.toMatchObject({ created: true });
  });
});
