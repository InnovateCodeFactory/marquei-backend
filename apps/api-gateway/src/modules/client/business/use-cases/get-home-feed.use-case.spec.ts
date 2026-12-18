import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import {
  GetHomeFeedUseCase,
  HOME_FEED_CANDIDATES_TTL_MS,
  HOME_FEED_NEARBY_RADIUS_M,
  HOME_FEED_SIGNALS_TTL_MS,
  formatDistance,
} from './get-home-feed.use-case';

const BRASILIA = { latitude: -15.7942, longitude: -47.8822 };
const OLD = new Date('2025-01-01T00:00:00Z');

type Row = Record<string, unknown>;

const candidateRow = (over: Row = {}): Row => ({
  id: 'b1',
  rating: 4.5,
  reviews_count: 20,
  created_at: OLD,
  is_verified: false,
  has_cover: true,
  has_logo: true,
  lat: BRASILIA.latitude,
  lng: BRASILIA.longitude,
  has_services: true,
  ...over,
});

/** Posição a `meters` metros ao norte do usuário (haversine dá exatamente isso em latitude pura). */
const at = (meters: number) => ({
  lat: BRASILIA.latitude + (meters / 6_371_000) * (180 / Math.PI),
  lng: BRASILIA.longitude,
});

const displayRow = (id: string, over: Row = {}): Row => ({
  id,
  name: `Negócio ${id}`,
  slug: `negocio-${id}`,
  logo: 'logo.png',
  coverImage: 'cover.png',
  is_verified: true,
  rating: 4.666666,
  reviews_count: 3,
  street: 'Quadra 5',
  number: '10',
  neighbourhood: 'Setor Industrial',
  city: 'Brasília',
  uf: 'DF',
  complement: null,
  business_category_custom: null,
  BusinessCategory: { id: 'cat1', name: 'Barbearia' },
  ...over,
});

/** Texto da consulta, venha ela como template tag ou como `Prisma.sql`. */
const textOf = (arg: unknown): string =>
  Array.isArray(arg) ? arg.join('?') : (arg as Prisma.Sql).sql;

function build({
  candidates = [candidateRow()],
  display = candidates.map((c) => displayRow(c.id as string)),
  plans = [] as Row[],
  demand = [] as Row[],
  stats = [{ avg_rated: 4.4, rated_count: 12 }] as Row[],
  maxPlanPrice = 23_990,
  whitelist = '',
  categories = ['cat1', 'cat2'],
}: {
  candidates?: Row[];
  display?: Row[];
  plans?: Row[];
  demand?: Row[];
  stats?: Row[];
  maxPlanPrice?: number;
  whitelist?: string;
  categories?: string[];
} = {}) {
  const queryRaw = jest.fn((first: unknown) => {
    const text = textOf(first);
    if (text.includes('FROM "BusinessSubscription"')) {
      return Promise.resolve(plans);
    }
    if (text.includes('FROM "Appointment"')) return Promise.resolve(demand);
    if (text.includes('AS avg_rated')) return Promise.resolve(stats);
    if (text.includes('AS max_plan_price')) {
      return Promise.resolve([{ max_plan_price: maxPlanPrice }]);
    }
    return Promise.resolve(candidates);
  });
  const findMany = jest.fn().mockResolvedValue(display);
  const categoryFindMany = jest
    .fn()
    .mockResolvedValue(categories.map((id) => ({ id })));
  const prisma = {
    $queryRaw: queryRaw,
    business: { findMany },
    businessCategory: { findMany: categoryFindMany },
  };
  const fs = {
    getPublicUrl: jest.fn(({ key }: { key: string | null }) =>
      key ? `https://cdn/${key}` : null,
    ),
  };
  const config = {
    get: jest.fn((key: string) =>
      key === 'TEST_BUSINESS_USER_WHITELIST' ? whitelist : undefined,
    ),
  } as unknown as ConfigService<never>;
  const useCase = new GetHomeFeedUseCase(
    prisma as never,
    fs as never,
    config as never,
  );
  return { useCase, queryRaw, findMany, categoryFindMany, fs, prisma };
}

const callsMatching = (queryRaw: jest.Mock, part: string) =>
  queryRaw.mock.calls.filter(([first]) => textOf(first).includes(part));

/** A consulta de candidatos é a única que lê `has_services`. */
const candidateSql = (queryRaw: jest.Mock): Prisma.Sql =>
  callsMatching(queryRaw, 'has_services')[0][0] as Prisma.Sql;

describe('GetHomeFeedUseCase', () => {
  it('devolve o item no formato do contrato do v2', async () => {
    const { useCase } = build();
    const res = await useCase.execute({});
    expect(res).toEqual({
      items: [
        {
          id: 'b1',
          name: 'Negócio b1',
          slug: 'negocio-b1',
          logo: 'https://cdn/logo.png',
          cover_image: 'https://cdn/cover.png',
          is_verified: true,
          address: expect.any(String),
          rating: 4.7,
          ratings_count: 3,
          distance: null,
          category: { id: 'cat1', name: 'Barbearia' },
        },
      ],
      page: 1,
      limit: 10,
      hasMorePages: false,
      sort: 'recommended',
      has_location: false,
    });
    // contrato novo não carrega total nem totalPages
    expect(res).not.toHaveProperty('total');
    expect(res).not.toHaveProperty('totalPages');
  });

  it('faz uma consulta de candidatos e uma de exibição, não uma por negócio', async () => {
    const { useCase, queryRaw, findMany } = build({
      candidates: ['a', 'b', 'c'].map((id) => candidateRow({ id })),
    });
    await useCase.execute({});
    expect(callsMatching(queryRaw, 'has_services')).toHaveLength(1);
    expect(findMany).toHaveBeenCalledTimes(1);
  });

  it('só busca campos de exibição da página pedida, na ordem do ranking', async () => {
    const candidates = ['a', 'b', 'c', 'd'].map((id, i) =>
      candidateRow({ id, rating: 4 + i * 0.2, reviews_count: 50 }),
    );
    const { useCase, findMany } = build({
      candidates,
      display: ['a', 'b', 'c', 'd'].map((id) => displayRow(id)),
    });
    const res = await useCase.execute({ page: 1, limit: 2 });
    const requested = findMany.mock.calls[0][0].where.id.in as string[];
    expect(requested).toHaveLength(2);
    expect(res.items.map((i) => i.id)).toEqual(requested);
    expect(res.hasMorePages).toBe(true);
  });

  it('páginas consecutivas não repetem nem pulam negócio', async () => {
    const candidates = Array.from({ length: 7 }, (_, i) =>
      candidateRow({ id: `n${i}`, rating: 4.5, reviews_count: 20 }),
    );
    const display = candidates.map((c) => displayRow(c.id as string));
    const seen: string[] = [];
    for (const page of [1, 2, 3]) {
      const { useCase } = build({ candidates, display });
      const res = await useCase.execute({ page, limit: 3 });
      seen.push(...res.items.map((i) => i.id));
      expect(res.hasMorePages).toBe(page < 3);
    }
    expect(seen).toHaveLength(7);
    expect(new Set(seen).size).toBe(7);
  });

  it('página além do fim devolve lista vazia sem consultar a exibição', async () => {
    const { useCase, findMany } = build();
    const res = await useCase.execute({ page: 5, limit: 10 });
    expect(res.items).toEqual([]);
    expect(res.hasMorePages).toBe(false);
    expect(findMany).not.toHaveBeenCalled();
  });

  it('sem candidatos não explode nem consulta a exibição', async () => {
    const { useCase, findMany } = build({ candidates: [] });
    const res = await useCase.execute({});
    expect(res.items).toEqual([]);
    expect(findMany).not.toHaveBeenCalled();
  });

  describe('ordenação', () => {
    it('nearby sem localização cai para recommended e informa a efetiva', async () => {
      const { useCase } = build();
      const res = await useCase.execute({ sort: 'nearby' });
      expect(res.sort).toBe('recommended');
      expect(res.has_location).toBe(false);
    });

    it('nearby com localização ordena por distância e formata a distância', async () => {
      const candidates = [
        candidateRow({ id: 'far', ...at(4_200) }),
        candidateRow({ id: 'near', ...at(850) }),
      ];
      const { useCase } = build({ candidates });
      const res = await useCase.execute({ sort: 'nearby', ...BRASILIA });
      expect(res.sort).toBe('nearby');
      expect(res.items.map((i) => [i.id, i.distance])).toEqual([
        ['near', '850m'],
        ['far', '4.2km'],
      ]);
    });

    it('nearby descarta negócio fora do raio', async () => {
      const candidates = [
        candidateRow({ id: 'in', ...at(HOME_FEED_NEARBY_RADIUS_M - 50) }),
        candidateRow({ id: 'out', ...at(HOME_FEED_NEARBY_RADIUS_M + 50) }),
      ];
      const { useCase } = build({ candidates });
      const res = await useCase.execute({ sort: 'nearby', ...BRASILIA });
      expect(res.items.map((i) => i.id)).toEqual(['in']);
    });

    it('rating usa a nota suavizada: 5,0 com 1 avaliação fica abaixo de 4,8 com 200', async () => {
      const candidates = [
        candidateRow({ id: 'lucky', rating: 5, reviews_count: 1 }),
        candidateRow({ id: 'proven', rating: 4.8, reviews_count: 200 }),
      ];
      const { useCase } = build({ candidates });
      const res = await useCase.execute({ sort: 'rating' });
      expect(res.items.map((i) => i.id)).toEqual(['proven', 'lucky']);
    });

    it('recommended mostra a distância quando há localização', async () => {
      const { useCase } = build({
        candidates: [candidateRow({ ...at(1_234) })],
      });
      const res = await useCase.execute({ ...BRASILIA });
      expect(res.has_location).toBe(true);
      expect(res.items[0].distance).toBe('1.2km');
    });

    it('localização com um só eixo conta como sem localização', async () => {
      const { useCase } = build();
      const res = await useCase.execute({
        sort: 'nearby',
        latitude: BRASILIA.latitude,
      });
      expect(res.has_location).toBe(false);
      expect(res.sort).toBe('recommended');
    });

    it('plano vigente e demanda recente entram no recommended', async () => {
      const candidates = [
        candidateRow({ id: 'plain' }),
        candidateRow({ id: 'paid' }),
      ];
      const { useCase } = build({
        candidates,
        plans: [{ business_id: 'paid', plan_price: 4_990 }],
      });
      const paid = await useCase.execute({});
      expect(paid.items[0].id).toBe('paid');

      const busy = build({
        candidates,
        demand: [{ business_id: 'plain', completed_recent: 40 }],
      });
      const res = await busy.useCase.execute({});
      expect(res.items[0].id).toBe('plain');
    });

    it('negócio sem serviço ativo fica por último mesmo com plano e nota máximos', async () => {
      const candidates = [
        candidateRow({
          id: 'unbookable',
          rating: 5,
          reviews_count: 300,
          has_services: false,
        }),
        candidateRow({ id: 'ok', rating: 3.5, reviews_count: 4 }),
      ];
      const { useCase } = build({
        candidates,
        plans: [{ business_id: 'unbookable', plan_price: 23_990 }],
      });
      const res = await useCase.execute({});
      expect(res.items.map((i) => i.id)).toEqual(['ok', 'unbookable']);
    });
  });

  describe('cache dos candidatos', () => {
    afterEach(() => jest.restoreAllMocks());

    it('paginar não volta ao banco: uma consulta de candidatos para N páginas', async () => {
      const { useCase, queryRaw } = build({
        candidates: Array.from({ length: 6 }, (_, i) =>
          candidateRow({ id: `n${i}` }),
        ),
      });
      for (const page of [1, 2, 3]) {
        await useCase.execute({ page, limit: 2 });
      }
      expect(callsMatching(queryRaw, 'has_services')).toHaveLength(1);
    });

    it('recarrega depois do TTL', async () => {
      const start = 1_800_000_000_000;
      const spy = jest.spyOn(Date, 'now').mockReturnValue(start);
      const { useCase, queryRaw } = build();
      await useCase.execute({});
      spy.mockReturnValue(start + HOME_FEED_CANDIDATES_TTL_MS + 1);
      await useCase.execute({});
      expect(callsMatching(queryRaw, 'has_services')).toHaveLength(2);
    });

    it('filtros diferentes têm entradas diferentes', async () => {
      const { useCase, queryRaw } = build();
      await useCase.execute({});
      await useCase.execute({ category_id: 'cat1' });
      await useCase.execute({ category_id: 'cat1' });
      await useCase.execute({ preferred_content: 'MALE' as never });
      expect(callsMatching(queryRaw, 'has_services')).toHaveLength(3);
    });

    it('a localização do usuário não entra na chave: a distância é calculada em memória', async () => {
      const { useCase, queryRaw } = build({
        candidates: [candidateRow({ ...at(500) })],
      });
      const first = await useCase.execute({ ...BRASILIA });
      const second = await useCase.execute({
        latitude: BRASILIA.latitude + 0.05,
        longitude: BRASILIA.longitude,
      });
      expect(callsMatching(queryRaw, 'has_services')).toHaveLength(1);
      expect(first.items[0].distance).toBe('500m');
      expect(second.items[0].distance).not.toBe('500m');
    });

    it('usuário da whitelist de teste não compartilha entrada com o público', async () => {
      const { useCase, queryRaw } = build({ whitelist: 'user-1' });
      await useCase.execute({});
      await useCase.execute({}, { user: { id: 'user-1' } } as never);
      await useCase.execute({}, { user: { id: 'user-1' } } as never);
      expect(callsMatching(queryRaw, 'has_services')).toHaveLength(2);
    });

    it('requisições simultâneas compartilham uma única consulta', async () => {
      const { useCase, queryRaw } = build();
      await Promise.all([
        useCase.execute({}),
        useCase.execute({}),
        useCase.execute({}),
      ]);
      expect(callsMatching(queryRaw, 'has_services')).toHaveLength(1);
    });

    it('sem valor antigo, a falha da consulta sobe', async () => {
      const { useCase, queryRaw } = build();
      const original = queryRaw.getMockImplementation()!;
      queryRaw.mockImplementation((first: unknown) =>
        textOf(first).includes('has_services')
          ? Promise.reject(new Error('db fora'))
          : original(first),
      );
      await expect(useCase.execute({})).rejects.toThrow('db fora');
    });

    it('com valor antigo, a falha serve o antigo e espera antes de tentar de novo', async () => {
      const start = 1_800_000_000_000;
      const spy = jest.spyOn(Date, 'now').mockReturnValue(start);
      const { useCase, queryRaw } = build({
        candidates: [candidateRow({ id: 'a' })],
      });
      await useCase.execute({});
      const original = queryRaw.getMockImplementation()!;
      queryRaw.mockImplementation((first: unknown) =>
        textOf(first).includes('has_services')
          ? Promise.reject(new Error('db fora'))
          : original(first),
      );
      spy.mockReturnValue(start + HOME_FEED_CANDIDATES_TTL_MS + 1);
      const failed = await useCase.execute({});
      expect(failed.items.map((i) => i.id)).toEqual(['a']);
      const attempts = callsMatching(queryRaw, 'has_services').length;
      // logo depois: dentro do backoff, nenhuma consulta nova
      await useCase.execute({});
      await useCase.execute({});
      expect(callsMatching(queryRaw, 'has_services')).toHaveLength(attempts);
    });

    it('a exibição repete a elegibilidade: ativo e, para o público, não-teste', async () => {
      const anon = build();
      await anon.useCase.execute({});
      expect(anon.findMany.mock.calls[0][0].where).toMatchObject({
        is_active: true,
        is_test: false,
      });

      const allowed = build({ whitelist: 'user-1' });
      await allowed.useCase.execute({}, { user: { id: 'user-1' } } as never);
      const where = allowed.findMany.mock.calls[0][0].where;
      expect(where.is_active).toBe(true);
      expect(where).not.toHaveProperty('is_test');
    });
  });

  describe('categoria desconhecida (rota pública)', () => {
    it('devolve feed vazio sem consultar candidatos', async () => {
      const { useCase, queryRaw, findMany } = build();
      const res = await useCase.execute({ category_id: 'nao-existe' });
      expect(res).toMatchObject({
        items: [],
        hasMorePages: false,
        sort: 'recommended',
      });
      expect(callsMatching(queryRaw, 'has_services')).toHaveLength(0);
      expect(findMany).not.toHaveBeenCalled();
    });

    it('muitos category_id aleatórios não furam nem expulsam o cache de candidatos', async () => {
      const { useCase, queryRaw } = build();
      await useCase.execute({});
      for (let i = 0; i < 300; i++) {
        await useCase.execute({ category_id: `lixo-${i}` });
      }
      await useCase.execute({});
      expect(callsMatching(queryRaw, 'has_services')).toHaveLength(1);
    });

    it('a lista de categorias é cacheada', async () => {
      const { useCase, categoryFindMany } = build();
      await useCase.execute({ category_id: 'cat1' });
      await useCase.execute({ category_id: 'cat2' });
      await useCase.execute({ category_id: 'lixo' });
      expect(categoryFindMany).toHaveBeenCalledTimes(1);
    });

    describe('categoria recém-criada', () => {
      afterEach(() => jest.restoreAllMocks());

      it('some do feed só até o recheck de 30 s, depois a lista é recarregada', async () => {
        const start = 1_800_000_000_000;
        const spy = jest.spyOn(Date, 'now').mockReturnValue(start);
        const { useCase, categoryFindMany } = build();
        await useCase.execute({ category_id: 'cat1' });
        categoryFindMany.mockResolvedValue([
          { id: 'cat1' },
          { id: 'cat2' },
          { id: 'nova' },
        ]);

        spy.mockReturnValue(start + 5_000);
        const early = await useCase.execute({ category_id: 'nova' });
        expect(early.items).toEqual([]);
        expect(categoryFindMany).toHaveBeenCalledTimes(1);

        spy.mockReturnValue(start + 31_000);
        const later = await useCase.execute({ category_id: 'nova' });
        expect(categoryFindMany).toHaveBeenCalledTimes(2);
        expect(later.items).toHaveLength(1);
      });

      it('palpites aleatórios recarregam a lista no máximo uma vez por intervalo', async () => {
        const start = 1_800_000_000_000;
        const spy = jest.spyOn(Date, 'now').mockReturnValue(start);
        const { useCase, categoryFindMany } = build();
        await useCase.execute({ category_id: 'cat1' });
        spy.mockReturnValue(start + 31_000);
        for (let i = 0; i < 100; i++) {
          await useCase.execute({ category_id: `lixo-${i}` });
        }
        expect(categoryFindMany).toHaveBeenCalledTimes(2);
      });
    });

    it('categoria que existe passa e filtra', async () => {
      const { useCase, queryRaw } = build();
      const res = await useCase.execute({ category_id: 'cat2' });
      expect(res.items).toHaveLength(1);
      expect(candidateSql(queryRaw).values).toContain('cat2');
    });

    it('falha ao carregar categorias sem cache sobe o erro', async () => {
      const { useCase, categoryFindMany } = build();
      categoryFindMany.mockRejectedValueOnce(new Error('db fora'));
      await expect(useCase.execute({ category_id: 'cat1' })).rejects.toThrow(
        'db fora',
      );
    });
  });

  describe('cache dos sinais lentos', () => {
    afterEach(() => jest.restoreAllMocks());

    it('reaproveita plano e demanda dentro do TTL', async () => {
      const { useCase, queryRaw } = build();
      await useCase.execute({});
      await useCase.execute({});
      expect(
        callsMatching(queryRaw, 'FROM "BusinessSubscription"'),
      ).toHaveLength(1);
      expect(callsMatching(queryRaw, 'FROM "Appointment"')).toHaveLength(1);
      expect(callsMatching(queryRaw, 'has_services')).toHaveLength(1);
    });

    it('recarrega depois do TTL', async () => {
      const start = 1_800_000_000_000;
      const spy = jest.spyOn(Date, 'now').mockReturnValue(start);
      const { useCase, queryRaw } = build();
      await useCase.execute({});
      spy.mockReturnValue(start + HOME_FEED_SIGNALS_TTL_MS + 1);
      await useCase.execute({});
      expect(
        callsMatching(queryRaw, 'FROM "BusinessSubscription"'),
      ).toHaveLength(2);
    });

    it('requisições simultâneas compartilham uma única carga', async () => {
      const { useCase, queryRaw } = build();
      await Promise.all([
        useCase.execute({}),
        useCase.execute({}),
        useCase.execute({}),
      ]);
      expect(
        callsMatching(queryRaw, 'FROM "BusinessSubscription"'),
      ).toHaveLength(1);
    });

    it('se a carga falhar e não há valor antigo, o feed sai só com os sinais ao vivo', async () => {
      const { useCase, queryRaw } = build({
        candidates: [candidateRow({ id: 'a' }), candidateRow({ id: 'b' })],
      });
      const original = queryRaw.getMockImplementation()!;
      queryRaw.mockImplementation((first: unknown) =>
        textOf(first).includes('FROM "BusinessSubscription"')
          ? Promise.reject(new Error('db fora'))
          : original(first),
      );
      const res = await useCase.execute({});
      expect(res.items.map((i) => i.id)).toEqual(['a', 'b']);
    });

    it('depois de falhar, espera antes de consultar os sinais de novo', async () => {
      const start = 1_800_000_000_000;
      const spy = jest.spyOn(Date, 'now').mockReturnValue(start);
      const { useCase, queryRaw } = build();
      const original = queryRaw.getMockImplementation()!;
      queryRaw.mockImplementation((first: unknown) =>
        textOf(first).includes('FROM "BusinessSubscription"')
          ? Promise.reject(new Error('db fora'))
          : original(first),
      );
      await useCase.execute({});
      await useCase.execute({});
      await useCase.execute({});
      expect(
        callsMatching(queryRaw, 'FROM "BusinessSubscription"'),
      ).toHaveLength(1);
      spy.mockReturnValue(start + 11_000);
      await useCase.execute({});
      expect(
        callsMatching(queryRaw, 'FROM "BusinessSubscription"'),
      ).toHaveLength(2);
    });

    it('se a recarga falhar, mantém o valor antigo', async () => {
      const start = 1_800_000_000_000;
      const spy = jest.spyOn(Date, 'now').mockReturnValue(start);
      const candidates = [
        candidateRow({ id: 'plain' }),
        candidateRow({ id: 'paid' }),
      ];
      const { useCase, queryRaw } = build({
        candidates,
        plans: [{ business_id: 'paid', plan_price: 4_990 }],
      });
      await useCase.execute({});
      const original = queryRaw.getMockImplementation()!;
      queryRaw.mockImplementation((first: unknown) =>
        textOf(first).includes('FROM "BusinessSubscription"')
          ? Promise.reject(new Error('db fora'))
          : original(first),
      );
      spy.mockReturnValue(start + HOME_FEED_SIGNALS_TTL_MS + 1);
      const res = await useCase.execute({});
      expect(res.items[0].id).toBe('paid');
    });
  });

  describe('filtros enviados ao banco', () => {
    it('categoria entra como parâmetro, nunca concatenada', async () => {
      const { useCase, queryRaw } = build({
        categories: ['x\'; DROP TABLE "Business";--'],
      });
      await useCase.execute({ category_id: 'x\'; DROP TABLE "Business";--' });
      const sql = candidateSql(queryRaw);
      expect(sql.values).toContain('x\'; DROP TABLE "Business";--');
      expect(sql.sql).not.toContain('DROP TABLE');
      expect(sql.sql).toContain('"businessCategoryId"');
    });

    it('sem categoria o filtro não existe', async () => {
      const { useCase, queryRaw } = build();
      await useCase.execute({});
      expect(candidateSql(queryRaw).sql).not.toContain('"businessCategoryId"');
    });

    it('conteúdo preferido MALE inclui BOTH; BOTH não filtra', async () => {
      const male = build();
      await male.useCase.execute({ preferred_content: 'MALE' as never });
      expect(candidateSql(male.queryRaw).values).toEqual(
        expect.arrayContaining(['MALE', 'BOTH']),
      );
      const both = build();
      await both.useCase.execute({ preferred_content: 'BOTH' as never });
      expect(candidateSql(both.queryRaw).sql).not.toContain('"public_type"');
    });

    it('negócio de teste só entra para usuário da whitelist', async () => {
      const anon = build();
      await anon.useCase.execute({});
      expect(candidateSql(anon.queryRaw).values).toContain(false);

      const allowed = build({ whitelist: 'user-1, user-2' });
      await allowed.useCase.execute({}, { user: { id: 'user-2' } } as never);
      expect(candidateSql(allowed.queryRaw).values).toContain(true);

      const stranger = build({ whitelist: 'user-1' });
      await stranger.useCase.execute({}, { user: { id: 'user-9' } } as never);
      expect(candidateSql(stranger.queryRaw).values).not.toContain(true);
    });

    it('a localização do usuário nunca vai ao SQL (distância é calculada em memória)', async () => {
      const { useCase, queryRaw } = build();
      await useCase.execute({ ...BRASILIA });
      const sql = candidateSql(queryRaw);
      expect(sql.values).not.toContain(BRASILIA.latitude);
      expect(sql.values).not.toContain(BRASILIA.longitude);
      expect(sql.sql).not.toContain('ST_Distance');
    });

    it('os sinais lentos ignoram negócio de teste e inativo', async () => {
      const { useCase, queryRaw } = build();
      await useCase.execute({});
      const stats = callsMatching(queryRaw, 'AS avg_rated')[0][0];
      expect(textOf(stats)).toContain('"is_test" = false');
      expect(textOf(stats)).toContain('"is_active" = true');
    });
  });

  describe('categoria do item', () => {
    it('usa a categoria personalizada quando não há categoria cadastrada', async () => {
      const { useCase } = build({
        display: [
          displayRow('b1', {
            BusinessCategory: null,
            business_category_custom: 'Estúdio de tatuagem',
          }),
        ],
      });
      const res = await useCase.execute({});
      expect(res.items[0].category).toEqual({
        id: null,
        name: 'Estúdio de tatuagem',
      });
    });

    it('sem categoria nenhuma devolve null', async () => {
      const { useCase } = build({
        display: [displayRow('b1', { BusinessCategory: null })],
      });
      const res = await useCase.execute({});
      expect(res.items[0].category).toBeNull();
    });
  });

  it('negócio removido entre o ranking e a exibição some sem erro', async () => {
    const { useCase } = build({
      candidates: [candidateRow({ id: 'gone' }), candidateRow({ id: 'kept' })],
      display: [displayRow('kept')],
    });
    const res = await useCase.execute({});
    expect(res.items.map((i) => i.id)).toEqual(['kept']);
  });

  it('negócio sem avaliação mostra nota 0 e contagem 0', async () => {
    const { useCase } = build({
      display: [displayRow('b1', { rating: null, reviews_count: null })],
    });
    const res = await useCase.execute({});
    expect(res.items[0].rating).toBe(0);
    expect(res.items[0].ratings_count).toBe(0);
  });
});

describe('formatDistance', () => {
  it.each([
    [0, '0m'],
    [850.4, '850m'],
    [999.6, '1000m'],
    [1000, '1km'],
    [3249, '3.2km'],
  ])('%s m vira %s', (meters, label) => {
    expect(formatDistance(meters)).toBe(label);
  });
});
