import { PrismaService } from '@app/shared';
import { BusinessPublicTypeEnum } from '@app/shared/enum';
import { EnvSchemaType } from '@app/shared/environment';
import { FileSystemService } from '@app/shared/services';
import { AppRequest } from '@app/shared/types/app-request';
import { buildAddress } from '@app/shared/utils';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import {
  GetHomeFeedDto,
  HomeFeedSort,
} from '../dto/requests/get-home-feed.dto';
import {
  HOME_RANKING,
  RankingCandidate,
  RankingContext,
  computePriorMean,
  haversineMeters,
  rankCandidates,
} from '../utils/home-feed-ranking';
import { canViewTestBusinesses } from '../utils/test-business-visibility';

/** Raio da ordenação "perto de você" no feed. Largo de propósito: a lista nunca fica vazia só porque o primeiro negócio está a 30 km. */
export const HOME_FEED_NEARBY_RADIUS_M = 100_000;
export const HOME_FEED_DEFAULT_LIMIT = 10;
/**
 * Plano vigente, demanda recente e média geral de nota mudam devagar e custam
 * agregações sobre `Appointment`. Ficam em memória por este tempo.
 */
export const HOME_FEED_SIGNALS_TTL_MS = 120_000;
/**
 * Conjunto de negócios elegíveis por filtro (categoria, conteúdo preferido,
 * visibilidade de teste). A rota é pública e o custo do ranking é proporcional
 * ao número de negócios, então o banco não pode ser consultado a cada página:
 * a distância é calculada em memória a partir de latitude e longitude. Serviço
 * recém-ativado e nota nova aparecem em até este tempo.
 */
export const HOME_FEED_CANDIDATES_TTL_MS = 30_000;
/** Teto de combinações de filtro em cache. Só categorias que existem entram, então o espaço real é pequeno (categorias x 3 conteúdos x 2 visibilidades). */
const CANDIDATES_CACHE_MAX_ENTRIES = 128;
/** Lista de categorias muda raramente. */
const CATEGORIES_TTL_MS = 300_000;
/** Id fora da lista com cache mais velho que isto recarrega a lista (categoria recém-criada), no máximo uma vez por intervalo. */
const CATEGORIES_MISS_RECHECK_MS = 30_000;
/** Depois de uma falha de recarga, espera isto antes de tentar de novo. */
const RELOAD_BACKOFF_MS = 10_000;

export type HomeFeedCategory = { id: string | null; name: string };

export type HomeFeedItem = {
  id: string;
  name: string;
  slug: string;
  logo: string | null;
  cover_image: string | null;
  is_verified: boolean;
  address: string;
  rating: number;
  ratings_count: number;
  /** Distância legível ("850m", "3.2km") ou null quando não há localização. */
  distance: string | null;
  category: HomeFeedCategory | null;
};

type BaseRow = {
  id: string;
  rating: number | null;
  reviews_count: number | null;
  created_at: Date;
  is_verified: boolean;
  has_cover: boolean;
  has_logo: boolean;
  lat: number | null;
  lng: number | null;
  has_services: boolean;
};

type BusinessSignals = { plan_price: number; completed_recent: number };

type GlobalSignals = {
  byBusiness: Map<string, BusinessSignals>;
  priorMean: number;
  maxPlanPrice: number;
};

type Cached<T> = { loadedAt: number; value: T };

const EMPTY_SIGNALS: GlobalSignals = {
  byBusiness: new Map(),
  priorMean: computePriorMean(0, 0),
  maxPlanPrice: 0,
};

export const formatDistance = (meters: number): string =>
  meters < 1000
    ? `${Math.round(meters)}m`
    : `${Number((meters / 1000).toFixed(1))}km`;

/**
 * Feed único da home (v2). Uma lista paginada, ordenada e filtrada no servidor.
 * Um negócio aparece uma única vez, então não existe duplicação entre seções
 * como no `POST /client/business/sections` (v1, que continua intacto).
 *
 * Fluxo: os negócios elegíveis e os sinais lentos (plano, demanda, média geral)
 * vêm de caches curtos em memória, o ranking roda em memória
 * (`home-feed-ranking.ts`) e só a página pedida vai ao banco, para os campos de
 * exibição. Em regime, uma requisição de feed custa uma consulta ao banco.
 */
@Injectable()
export class GetHomeFeedUseCase {
  private readonly logger = new Logger(GetHomeFeedUseCase.name);
  private signalsCache: Cached<GlobalSignals> | null = null;
  private signalsLoading: Promise<GlobalSignals> | null = null;
  private categoriesCache: Cached<Set<string>> | null = null;
  private categoriesLoading: Promise<Set<string>> | null = null;
  private readonly candidatesCache = new Map<string, Cached<BaseRow[]>>();
  private readonly candidatesLoading = new Map<string, Promise<BaseRow[]>>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly fs: FileSystemService,
    private readonly config: ConfigService<EnvSchemaType>,
  ) {}

  async execute(payload: GetHomeFeedDto, req?: AppRequest) {
    const page = payload.page ?? 1;
    const limit = payload.limit ?? HOME_FEED_DEFAULT_LIMIT;
    const userId = req?.user?.id ?? null;
    const origin =
      typeof payload.latitude === 'number' &&
      typeof payload.longitude === 'number'
        ? { latitude: payload.latitude, longitude: payload.longitude }
        : null;
    const hasLocation = origin !== null;

    // `nearby` sem localização não tem como funcionar: cai para `recommended`
    // e devolve a ordenação efetiva para o app saber o que foi aplicado.
    const sort: HomeFeedSort =
      payload.sort === 'nearby' && !hasLocation
        ? 'recommended'
        : (payload.sort ?? 'recommended');

    // Rota pública: categoria desconhecida não consulta nem ocupa o cache de
    // candidatos (senão `category_id` aleatório contornaria o cache e o expulsaria).
    if (
      payload.category_id &&
      !(await this.categoryExists(payload.category_id))
    ) {
      return {
        items: [] as HomeFeedItem[],
        page,
        limit,
        hasMorePages: false,
        sort,
        has_location: hasLocation,
      };
    }

    const [rows, signals] = await Promise.all([
      this.getCandidateRows(payload, userId),
      this.getSignals(),
    ]);
    const candidates = this.toCandidates(rows, signals, origin);
    const context: RankingContext = {
      now: new Date(),
      hasLocation,
      priorMean: signals.priorMean,
      maxPlanPrice: signals.maxPlanPrice,
    };
    const pool =
      sort === 'nearby'
        ? candidates.filter(
            (c) =>
              c.distance_m != null && c.distance_m <= HOME_FEED_NEARBY_RADIUS_M,
          )
        : candidates;

    const ranked = rankCandidates(pool, context, sort);
    const offset = (page - 1) * limit;
    const items = await this.loadItems(
      ranked.slice(offset, offset + limit),
      canViewTestBusinesses(this.config, userId),
    );

    return {
      items,
      page,
      limit,
      hasMorePages: offset + limit < ranked.length,
      sort,
      has_location: hasLocation,
    };
  }

  private toCandidates(
    rows: BaseRow[],
    signals: GlobalSignals,
    origin: { latitude: number; longitude: number } | null,
  ): RankingCandidate[] {
    return rows.map((row) => {
      const slow = signals.byBusiness.get(row.id);
      const distance_m =
        origin && row.lat != null && row.lng != null
          ? haversineMeters(origin, {
              latitude: Number(row.lat),
              longitude: Number(row.lng),
            })
          : null;
      return {
        id: row.id,
        rating: Number(row.rating ?? 0),
        reviews_count: Number(row.reviews_count ?? 0),
        created_at: row.created_at,
        is_verified: row.is_verified,
        has_cover: row.has_cover,
        has_logo: row.has_logo,
        distance_m,
        plan_price: slow?.plan_price ?? 0,
        completed_recent: slow?.completed_recent ?? 0,
        has_services: row.has_services,
      };
    });
  }

  /**
   * Negócios elegíveis para o filtro pedido, em cache curto por combinação de
   * filtros. Uma carga por chave de cada vez. Se a recarga falhar e há valor
   * antigo, usa o antigo e espera um tempo antes de tentar de novo; sem valor
   * antigo, o erro sobe (sem lista de negócios não há feed).
   */
  private async getCandidateRows(
    payload: GetHomeFeedDto,
    userId: string | null,
  ): Promise<BaseRow[]> {
    const includeTest = canViewTestBusinesses(this.config, userId);
    const preferred = payload.preferred_content;
    const publicTypes =
      preferred && preferred !== BusinessPublicTypeEnum.BOTH
        ? [preferred, BusinessPublicTypeEnum.BOTH]
        : null;
    const key = JSON.stringify([
      payload.category_id ?? null,
      publicTypes,
      includeTest,
    ]);

    const cached = this.candidatesCache.get(key);
    if (cached && Date.now() - cached.loadedAt < HOME_FEED_CANDIDATES_TTL_MS) {
      return cached.value;
    }
    const inflight = this.candidatesLoading.get(key);
    if (inflight) return inflight;

    const loading = this.queryCandidates(
      payload.category_id ?? null,
      publicTypes,
      includeTest,
    )
      .then((value) => {
        this.storeCandidates(key, { loadedAt: Date.now(), value });
        return value;
      })
      .catch((error: unknown) => {
        if (!cached) throw error;
        this.logger.warn(
          `Falha ao recarregar negócios do feed, usando cache antigo: ${this.messageOf(error)}`,
        );
        this.storeCandidates(key, {
          loadedAt:
            Date.now() - HOME_FEED_CANDIDATES_TTL_MS + RELOAD_BACKOFF_MS,
          value: cached.value,
        });
        return cached.value;
      })
      .finally(() => {
        this.candidatesLoading.delete(key);
      });
    this.candidatesLoading.set(key, loading);
    return loading;
  }

  private storeCandidates(key: string, entry: Cached<BaseRow[]>) {
    this.candidatesCache.delete(key);
    this.candidatesCache.set(key, entry);
    // Map preserva a ordem de inserção: o primeiro é o mais antigo.
    while (this.candidatesCache.size > CANDIDATES_CACHE_MAX_ENTRIES) {
      const oldest = this.candidatesCache.keys().next().value as string;
      this.candidatesCache.delete(oldest);
    }
  }

  private queryCandidates(
    categoryId: string | null,
    publicTypes: string[] | null,
    includeTest: boolean,
  ): Promise<BaseRow[]> {
    const categoryFilter = categoryId
      ? Prisma.sql`AND b."businessCategoryId" = ${categoryId}`
      : Prisma.empty;
    const publicTypeFilter = publicTypes
      ? Prisma.sql`AND b."public_type"::text IN (${Prisma.join(publicTypes)})`
      : Prisma.empty;
    return this.prisma.$queryRaw<BaseRow[]>(Prisma.sql`
      SELECT
        b."id",
        b."rating",
        b."reviews_count",
        b."created_at",
        b."is_verified",
        (b."coverImage" IS NOT NULL) AS has_cover,
        (b."logo" IS NOT NULL) AS has_logo,
        COALESCE(ST_Y(b."location"::geometry), b."latitude") AS lat,
        COALESCE(ST_X(b."location"::geometry), b."longitude") AS lng,
        EXISTS (
          SELECT 1 FROM "Service" sv
          WHERE sv."businessId" = b."id" AND sv."is_active" = true
        ) AS has_services
      FROM "Business" b
      WHERE b."is_active" = true
        AND (b."is_test" = false OR ${includeTest}::boolean = true)
        ${categoryFilter}
        ${publicTypeFilter}
    `);
  }

  /**
   * Sinais lentos, em cache por instância. Uma só carga por vez (requisições
   * concorrentes esperam a mesma promessa). Se o banco falhar na recarga, usa o
   * valor antigo e espera um tempo antes de tentar de novo; sem valor antigo, o
   * feed sai só com os sinais ao vivo em vez de a home inteira falhar por causa
   * de plano e demanda.
   */
  private async getSignals(): Promise<GlobalSignals> {
    const cached = this.signalsCache;
    if (cached && Date.now() - cached.loadedAt < HOME_FEED_SIGNALS_TTL_MS) {
      return cached.value;
    }
    if (!this.signalsLoading) {
      this.signalsLoading = this.loadSignals()
        .then((value) => {
          this.signalsCache = { loadedAt: Date.now(), value };
          return value;
        })
        .catch((error: unknown) => {
          this.logger.warn(
            `Falha ao carregar sinais do feed: ${this.messageOf(error)}`,
          );
          const value = cached?.value ?? EMPTY_SIGNALS;
          this.signalsCache = {
            loadedAt: Date.now() - HOME_FEED_SIGNALS_TTL_MS + RELOAD_BACKOFF_MS,
            value,
          };
          return value;
        })
        .finally(() => {
          this.signalsLoading = null;
        });
    }
    return this.signalsLoading;
  }

  private async categoryExists(id: string): Promise<boolean> {
    const cached = this.categoriesCache;
    if (cached) {
      const age = Date.now() - cached.loadedAt;
      if (age < CATEGORIES_TTL_MS) {
        if (cached.value.has(id) || age < CATEGORIES_MISS_RECHECK_MS) {
          return cached.value.has(id);
        }
      }
    }
    if (!this.categoriesLoading) {
      this.categoriesLoading = this.prisma.businessCategory
        .findMany({ select: { id: true } })
        .then((rows) => {
          const value = new Set(rows.map((row) => row.id));
          this.categoriesCache = { loadedAt: Date.now(), value };
          return value;
        })
        .catch((error: unknown) => {
          if (!cached) throw error;
          this.logger.warn(
            `Falha ao recarregar categorias, usando cache antigo: ${this.messageOf(error)}`,
          );
          this.categoriesCache = {
            // idade de 20 s: acertos seguem no cache e um novo palpite só recarrega daqui a 10 s
            loadedAt:
              Date.now() - CATEGORIES_MISS_RECHECK_MS + RELOAD_BACKOFF_MS,
            value: cached.value,
          };
          return cached.value;
        })
        .finally(() => {
          this.categoriesLoading = null;
        });
    }
    return (await this.categoriesLoading).has(id);
  }

  private messageOf(error: unknown) {
    return error instanceof Error ? error.message : 'erro desconhecido';
  }

  private async loadSignals(): Promise<GlobalSignals> {
    const [plans, demand, stats, maxPrice] = await Promise.all([
      this.prisma.$queryRaw<{ business_id: string; plan_price: number }[]>`
        SELECT bs."businessId" AS business_id,
               MAX(p."price_in_cents")::int AS plan_price
        FROM "BusinessSubscription" bs
        JOIN "Plan" p ON p."id" = bs."planId"
        WHERE bs."status" IN ('ACTIVE', 'TRIALING', 'PAST_DUE')
          AND bs."current_period_end" > NOW()
        GROUP BY bs."businessId"
      `,
      this.prisma.$queryRaw<
        { business_id: string; completed_recent: number }[]
      >`
        SELECT s."businessId" AS business_id,
               COUNT(*)::int AS completed_recent
        FROM "Appointment" a
        JOIN "Service" s ON s."id" = a."service_id"
        WHERE a."status" = 'COMPLETED'
          AND a."start_at_utc" >= NOW() - (${HOME_RANKING.popularityWindowDays}::int * INTERVAL '1 day')
        GROUP BY s."businessId"
      `,
      this.prisma.$queryRaw<
        { avg_rated: number | null; rated_count: number }[]
      >`
        SELECT AVG(b."rating") FILTER (WHERE b."reviews_count" > 0)::float AS avg_rated,
               (COUNT(*) FILTER (WHERE b."reviews_count" > 0))::int AS rated_count
        FROM "Business" b
        WHERE b."is_active" = true AND b."is_test" = false
      `,
      this.prisma.$queryRaw<{ max_plan_price: number }[]>`
        SELECT COALESCE(MAX("price_in_cents"), 0)::int AS max_plan_price
        FROM "Plan"
        WHERE "is_active" = true
      `,
    ]);

    const byBusiness = new Map<string, BusinessSignals>();
    for (const row of plans) {
      byBusiness.set(row.business_id, {
        plan_price: Number(row.plan_price),
        completed_recent: 0,
      });
    }
    for (const row of demand) {
      const current = byBusiness.get(row.business_id) ?? {
        plan_price: 0,
        completed_recent: 0,
      };
      current.completed_recent = Number(row.completed_recent);
      byBusiness.set(row.business_id, current);
    }
    return {
      byBusiness,
      priorMean: computePriorMean(
        Number(stats[0]?.avg_rated ?? 0),
        Number(stats[0]?.rated_count ?? 0),
      ),
      maxPlanPrice: Number(maxPrice[0]?.max_plan_price ?? 0),
    };
  }

  /** Campos de exibição da página: uma consulta, na ordem do ranking. */
  private async loadItems(
    page: RankingCandidate[],
    includeTest: boolean,
  ): Promise<HomeFeedItem[]> {
    if (!page.length) return [];
    const rows = await this.prisma.business.findMany({
      // Elegibilidade de novo: o cache de candidatos pode ter até 30 s de idade
      // e negócio desativado ou marcado como teste nesse intervalo não pode vazar.
      where: {
        id: { in: page.map((c) => c.id) },
        is_active: true,
        ...(includeTest ? {} : { is_test: false }),
      },
      select: {
        id: true,
        name: true,
        slug: true,
        logo: true,
        coverImage: true,
        is_verified: true,
        rating: true,
        reviews_count: true,
        street: true,
        number: true,
        neighbourhood: true,
        city: true,
        uf: true,
        complement: true,
        business_category_custom: true,
        BusinessCategory: { select: { id: true, name: true } },
      },
    });
    const byId = new Map(rows.map((row) => [row.id, row]));
    const items: HomeFeedItem[] = [];
    for (const candidate of page) {
      const row = byId.get(candidate.id);
      // Apagado entre o cache de candidatos e esta consulta: some da página.
      if (!row) continue;
      let category: HomeFeedCategory | null = null;
      if (row.BusinessCategory) {
        category = {
          id: row.BusinessCategory.id,
          name: row.BusinessCategory.name,
        };
      } else if (row.business_category_custom) {
        category = { id: null, name: row.business_category_custom };
      }
      items.push({
        id: row.id,
        name: row.name,
        slug: row.slug,
        logo: this.fs.getPublicUrl({ key: row.logo }),
        cover_image: this.fs.getPublicUrl({ key: row.coverImage }),
        is_verified: row.is_verified,
        address: buildAddress(row),
        rating: Number(Number(row.rating ?? 0).toFixed(1)),
        ratings_count: row.reviews_count ?? 0,
        distance:
          candidate.distance_m == null
            ? null
            : formatDistance(candidate.distance_m),
        category,
      });
    }
    return items;
  }
}
