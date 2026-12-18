import { BadRequestException } from '@nestjs/common';
import { CreateAccountUseCase } from './create-account.use-case';

const weekday = {
  times: [{ startTime: '09:00', endTime: '18:00' }],
  closed: false,
};
const closedDay = { times: [], closed: true };
// índice 0 = domingo (ordem legada do backend)
const openingHours = [
  closedDay,
  weekday,
  weekday,
  weekday,
  weekday,
  weekday,
  { times: [{ startTime: '09:00', endTime: '13:00' }], closed: false },
];

const baseDto = (overrides: Record<string, unknown> = {}, business = {}) =>
  ({
    name: 'Ana Souza',
    email: 'Ana@Example.com',
    password: 'segredo123',
    phone: '61999998888',
    documentNumber: '12345678901',
    business: {
      name: 'Studio Ana',
      category: 'cat-1',
      placeType: 'place-1',
      publicType: 'BOTH',
      zipCode: '70040010',
      street: 'Rua A',
      neighbourhood: 'Centro',
      number: '10',
      city: 'Brasília',
      uf: 'DF',
      latitude: -15.79,
      longitude: -47.88,
      openingHours,
      ...business,
    },
    ...overrides,
  }) as any;

function build() {
  const tx = {
    business: {
      create: jest
        .fn()
        .mockResolvedValue({ id: 'biz-1', owner: { id: 'user-1' } }),
    },
    professionalProfile: {
      create: jest.fn().mockResolvedValue({ id: 'profile-1' }),
    },
    currentSelectedBusiness: { create: jest.fn().mockResolvedValue({}) },
  };
  const prisma = {
    user: { findUnique: jest.fn().mockResolvedValue(null) },
    business: { findUnique: jest.fn().mockResolvedValue(null) },
    mailValidation: { findFirst: jest.fn().mockResolvedValue({ id: 'mv-1' }) },
    whatsAppValidation: {
      findFirst: jest.fn().mockResolvedValue({ id: 'wv-1' }),
    },
    plan: { findFirst: jest.fn().mockResolvedValue({ id: 'plan-1' }) },
    $transaction: jest.fn<
      Promise<unknown>,
      [(t: typeof tx) => Promise<unknown>]
    >((cb) => cb(tx)),
  };
  const hashing = { hash: jest.fn().mockResolvedValue('hashed') };
  const rmq = { publishToQueue: jest.fn().mockResolvedValue(undefined) };
  const geocode = {
    executeForAccount: jest
      .fn()
      .mockResolvedValue({ latitude: -23.5, longitude: -46.6 }),
  };
  const useCase = new CreateAccountUseCase(
    prisma as any,
    hashing as any,
    rmq as any,
    geocode as any,
  );
  return { useCase, prisma, tx, hashing, rmq, geocode };
}

describe('CreateAccountUseCase', () => {
  it('preserva o pino enviado por apps antigos e não geocodifica', async () => {
    const { useCase, tx, geocode } = build();

    await useCase.execute(baseDto());

    expect(geocode.executeForAccount).not.toHaveBeenCalled();
    expect(tx.business.create.mock.calls[0][0].data).toMatchObject({
      latitude: -15.79,
      longitude: -47.88,
    });
  });

  it('geocodifica no servidor quando o app não envia coordenadas', async () => {
    const { useCase, tx, geocode } = build();

    await useCase.execute(
      baseDto({}, { latitude: undefined, longitude: undefined }),
    );

    expect(geocode.executeForAccount).toHaveBeenCalledWith({
      street: 'Rua A',
      number: '10',
      city: 'Brasília',
      uf: 'DF',
      zipCode: '70040010',
    });
    expect(tx.business.create.mock.calls[0][0].data).toMatchObject({
      latitude: -23.5,
      longitude: -46.6,
    });
  });

  it('rejeita par de coordenadas incompleto', async () => {
    const { useCase, prisma } = build();

    await expect(
      useCase.execute(baseDto({}, { longitude: undefined })),
    ).rejects.toThrow(BadRequestException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('não cria nada quando o geocode falha (nunca grava coordenada nula)', async () => {
    const { useCase, prisma, geocode, rmq } = build();
    geocode.executeForAccount.mockRejectedValue(
      new BadRequestException('Não localizamos o endereço.'),
    );

    await expect(
      useCase.execute(
        baseDto({}, { latitude: undefined, longitude: undefined }),
      ),
    ).rejects.toThrow('Não localizamos o endereço.');
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(rmq.publishToQueue).not.toHaveBeenCalled();
  });

  it('aceita cadastro sem CPF e grava document_number nulo', async () => {
    const { useCase, tx } = build();

    await useCase.execute(baseDto({ documentNumber: undefined }));

    expect(
      tx.business.create.mock.calls[0][0].data.owner.create.document_number,
    ).toBeNull();
  });

  it('mantém o CPF legado quando enviado', async () => {
    const { useCase, tx } = build();

    await useCase.execute(baseDto());

    expect(
      tx.business.create.mock.calls[0][0].data.owner.create.document_number,
    ).toBe('12345678901');
  });

  it('grava os 7 dias na ordem legada (domingo = índice 0)', async () => {
    const { useCase, tx } = build();

    await useCase.execute(baseDto());

    const saved = JSON.parse(
      tx.business.create.mock.calls[0][0].data.opening_hours,
    );
    expect(saved).toHaveLength(7);
    expect(saved[0]).toMatchObject({ day: 'SUNDAY', closed: true, times: [] });
    expect(saved[6]).toMatchObject({
      day: 'SATURDAY',
      times: [{ startTime: '09:00', endTime: '13:00' }],
    });
  });

  it('falha de fila após o commit não derruba a criação', async () => {
    const { useCase, rmq } = build();
    rmq.publishToQueue.mockRejectedValue(new Error('rabbit fora do ar'));

    await expect(useCase.execute(baseDto())).resolves.toBeNull();
  });

  it('mapeia corrida de slug (P2002) para erro de negócio', async () => {
    const { useCase, prisma } = build();
    prisma.$transaction.mockRejectedValue({
      code: 'P2002',
      meta: { target: ['slug'] },
    });

    await expect(useCase.execute(baseDto())).rejects.toThrow(
      'Negócio já cadastrado com esse nome',
    );
  });

  it('mapeia corrida de e-mail (P2002) para erro de negócio', async () => {
    const { useCase, prisma } = build();
    prisma.$transaction.mockRejectedValue({
      code: 'P2002',
      meta: { target: ['email', 'user_type'] },
    });

    await expect(useCase.execute(baseDto())).rejects.toThrow(
      'Email já está em uso',
    );
  });
  it('não rotula outra unique constraint como e-mail duplicado', async () => {
    const { useCase, prisma } = build();
    const original = { code: 'P2002', meta: { target: ['business_id'] } };
    prisma.$transaction.mockRejectedValue(original);

    await expect(useCase.execute(baseDto())).rejects.toBe(original);
  });

  it('publicação pendurada no broker não segura a resposta', async () => {
    jest.useFakeTimers();
    try {
      const { useCase, rmq } = build();
      rmq.publishToQueue.mockReturnValue(new Promise(() => undefined));

      const result = useCase.execute(baseDto());
      await jest.advanceTimersByTimeAsync(3100);

      await expect(result).resolves.toBeNull();
    } finally {
      jest.useRealTimers();
    }
  });
  it('exige o WhatsApp validado no servidor (nada é gravado sem ele)', async () => {
    const { useCase, prisma, rmq } = build();
    prisma.whatsAppValidation.findFirst.mockResolvedValue(null);

    await expect(useCase.execute(baseDto())).rejects.toThrow(
      'Telefone não validado',
    );
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(rmq.publishToQueue).not.toHaveBeenCalled();
  });

  it('consulta a validação do WhatsApp pelo número internacional, tipo profissional e janela de 15 min', async () => {
    const { useCase, prisma } = build();

    await useCase.execute(baseDto());

    const where = prisma.whatsAppValidation.findFirst.mock.calls[0][0].where;
    expect(where).toMatchObject({
      phone_number: '5561999998888',
      user_type: 'PROFESSIONAL',
      validated: true,
      type: 'VALIDATION_CODE',
    });
    const windowMs = Date.now() - where.validated_at.gte.getTime();
    expect(windowMs).toBeGreaterThan(14 * 60 * 1000);
    expect(windowMs).toBeLessThan(16 * 60 * 1000);
  });
  it('vincula a prova do WhatsApp ao id da tentativa quando o app envia', async () => {
    const { useCase, prisma } = build();

    await useCase.execute(baseDto({ phone_validation_request_id: 'req-abc' }));

    expect(
      prisma.whatsAppValidation.findFirst.mock.calls[0][0].where,
    ).toMatchObject({
      request_id: 'req-abc',
      phone_number: '5561999998888',
      validated: true,
    });
  });

  it('sem id (app antigo) não filtra por request_id', async () => {
    const { useCase, prisma } = build();

    await useCase.execute(baseDto());

    expect(
      'request_id' in
        prisma.whatsAppValidation.findFirst.mock.calls[0][0].where,
    ).toBe(false);
  });
});
