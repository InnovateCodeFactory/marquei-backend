/**
 * Ranking do feed da home (v2). Funções puras, sem Nest nem banco.
 *
 * O v1 ordenava em cascata estrita: plano pago, preço do plano, nota, avaliações,
 * agendamentos, distância. Isso gera distorções conhecidas: nota 5,0 com uma
 * avaliação passa de 4,8 com 200; qualquer plano pago vence qualquer negócio sem
 * plano, por pior que seja; a distância só desempata, então com localização ligada
 * quem está a 40 km aparece antes de quem está a 500 m.
 *
 * Aqui cada sinal vira um valor de 0 a 1 e o score é a soma ponderada. O plano
 * continua pesando (é o que o profissional compra), mas como bônus limitado:
 * um negócio muito melhor e mais próximo supera um pago medíocre.
 */

export const HOME_RANKING = {
  weights: {
    quality: 0.35,
    popularity: 0.15,
    proximity: 0.25,
    plan: 0.15,
    freshness: 0.04,
    profile: 0.06,
  },
  /** Nota "emprestada" da média geral para cada negócio, em avaliações. Poucas avaliações puxam a nota para a média. */
  ratingPriorWeight: 5,
  /** Nota de referência quando quase ninguém avaliou ainda, e quantos negócios avaliados são necessários para confiar na média real. */
  ratingFallbackMean: 4.3,
  ratingMeanConfidence: 10,
  /** Janela de demanda: agendamentos concluídos dos últimos N dias. */
  popularityWindowDays: 90,
  /** Agendamentos concluídos na janela que já valem popularidade máxima (escala logarítmica). */
  popularityCap: 40,
  /** Distância em que a proximidade cai para 1/e (~37%). Meia-vida de ~7 km. */
  proximityScaleM: 10_000,
  /** Negócio novo ganha exposição que decai até zerar nesta idade. */
  freshnessDays: 30,
  /** Plano pago vale no mínimo isto; o resto vem do preço relativo ao maior plano. */
  planFloor: 0.6,
} as const;

export type RankSort = 'recommended' | 'nearby' | 'rating';

export type RankingCandidate = {
  id: string;
  rating: number;
  reviews_count: number;
  created_at: Date;
  is_verified: boolean;
  has_cover: boolean;
  has_logo: boolean;
  /** Metros até o usuário; null sem localização. */
  distance_m: number | null;
  /** Preço do maior plano pago vigente, em centavos; 0 sem plano pago. */
  plan_price: number;
  /** Agendamentos concluídos na janela de popularidade. */
  completed_recent: number;
  /** Tem ao menos um serviço ativo (sem isso não dá para agendar). */
  has_services: boolean;
};

export type RankingContext = {
  now: Date;
  /** Média de nota dos negócios, já suavizada por `computePriorMean`. */
  priorMean: number;
  /** Preço do plano ativo mais caro, em centavos. */
  maxPlanPrice: number;
  hasLocation: boolean;
};

/** Distância em metros entre dois pontos (esfera de 6.371 km; erro < 0,5% frente ao PostGIS, suficiente para ranking e rótulo). */
export const haversineMeters = (
  from: { latitude: number; longitude: number },
  to: { latitude: number; longitude: number },
): number => {
  const rad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = rad(to.latitude - from.latitude);
  const dLng = rad(to.longitude - from.longitude);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(from.latitude)) *
      Math.cos(rad(to.latitude)) *
      Math.sin(dLng / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.min(1, Math.sqrt(a)));
};

const clamp01 = (value: number) => Math.min(1, Math.max(0, value));

/** Média geral de nota, puxada para a referência quando há poucos negócios avaliados. */
export const computePriorMean = (avgRated: number, ratedCount: number) => {
  const { ratingFallbackMean: fallback, ratingMeanConfidence: k } =
    HOME_RANKING;
  const n = Math.max(0, ratedCount);
  if (n === 0 || !Number.isFinite(avgRated)) return fallback;
  return (n * avgRated + k * fallback) / (n + k);
};

/** Média bayesiana: quem tem poucas avaliações fica perto da média geral. */
export const bayesianRating = (
  rating: number,
  reviews: number,
  priorMean: number,
) => {
  const m = HOME_RANKING.ratingPriorWeight;
  const v = Math.max(0, reviews);
  const r = v > 0 ? rating : priorMean;
  return (v * r + m * priorMean) / (v + m);
};

/** 0 a 1, de nota 1 a 5. */
export const qualitySignal = (c: RankingCandidate, priorMean: number) =>
  clamp01((bayesianRating(c.rating, c.reviews_count, priorMean) - 1) / 4);

export const popularitySignal = (completedRecent: number) =>
  clamp01(
    Math.log1p(Math.max(0, completedRecent)) /
      Math.log1p(HOME_RANKING.popularityCap),
  );

export const proximitySignal = (distanceM: number | null) =>
  distanceM == null
    ? 0
    : Math.exp(-Math.max(0, distanceM) / HOME_RANKING.proximityScaleM);

export const planSignal = (planPrice: number, maxPlanPrice: number) => {
  if (planPrice <= 0) return 0;
  const relative = maxPlanPrice > 0 ? clamp01(planPrice / maxPlanPrice) : 0;
  return HOME_RANKING.planFloor + (1 - HOME_RANKING.planFloor) * relative;
};

export const freshnessSignal = (createdAt: Date, now: Date) => {
  const ageDays = (now.getTime() - createdAt.getTime()) / 86_400_000;
  return clamp01(1 - ageDays / HOME_RANKING.freshnessDays);
};

/** Perfil completo é o que o cartão da home mostra: capa, logo e selo. */
export const profileSignal = (c: RankingCandidate) =>
  (c.has_cover ? 0.5 : 0) + (c.has_logo ? 0.3 : 0) + (c.is_verified ? 0.2 : 0);

export const recommendedScore = (
  c: RankingCandidate,
  ctx: RankingContext,
): number => {
  const w = HOME_RANKING.weights;
  const raw =
    w.quality * qualitySignal(c, ctx.priorMean) +
    w.popularity * popularitySignal(c.completed_recent) +
    w.plan * planSignal(c.plan_price, ctx.maxPlanPrice) +
    w.freshness * freshnessSignal(c.created_at, ctx.now) +
    w.profile * profileSignal(c) +
    (ctx.hasLocation ? w.proximity * proximitySignal(c.distance_m) : 0);
  // Sem localização o peso da proximidade é redistribuído, para o score
  // continuar indo de 0 a 1 e não mudar de escala entre usuários.
  const total = ctx.hasLocation ? 1 : 1 - w.proximity;
  // 6 casas: remove ruído de ponto flutuante para o desempate ser estável.
  return Math.round((raw / total) * 1e6) / 1e6;
};

type Keyed = { c: RankingCandidate; keys: number[] };

/**
 * Ordena os candidatos. A primeira chave é sempre "dá para agendar" (negócio sem
 * serviço ativo vai para o fim); o resto depende da ordenação pedida e o `id`
 * fecha o empate, então a ordem é total e a paginação por offset não repete nem
 * pula negócio.
 */
export const rankCandidates = (
  candidates: RankingCandidate[],
  ctx: RankingContext,
  sort: RankSort,
): RankingCandidate[] => {
  const keyed: Keyed[] = candidates.map((c) => {
    const bookable = c.has_services ? 0 : 1;
    const score = recommendedScore(c, ctx);
    const quality = Math.round(qualitySignal(c, ctx.priorMean) * 1e6) / 1e6;
    const distance = Math.round(c.distance_m ?? Number.MAX_SAFE_INTEGER);
    if (sort === 'nearby') {
      return { c, keys: [bookable, distance, -score, -c.reviews_count] };
    }
    if (sort === 'rating') {
      return { c, keys: [bookable, -quality, -c.reviews_count, -score] };
    }
    return { c, keys: [bookable, -score, -c.reviews_count] };
  });
  keyed.sort((a, b) => {
    for (let i = 0; i < a.keys.length; i++) {
      if (a.keys[i] !== b.keys[i]) return a.keys[i] - b.keys[i];
    }
    return a.c.id < b.c.id ? -1 : a.c.id > b.c.id ? 1 : 0;
  });
  return keyed.map((k) => k.c);
};
