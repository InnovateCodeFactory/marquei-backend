import {
  HOME_RANKING,
  RankingCandidate,
  RankingContext,
  bayesianRating,
  computePriorMean,
  freshnessSignal,
  haversineMeters,
  planSignal,
  popularitySignal,
  proximitySignal,
  rankCandidates,
  recommendedScore,
} from './home-feed-ranking';

const NOW = new Date('2026-12-17T12:00:00Z');
const OLD = new Date('2025-01-01T00:00:00Z');

const candidate = (over: Partial<RankingCandidate> = {}): RankingCandidate => ({
  id: 'b1',
  rating: 4.5,
  reviews_count: 20,
  created_at: OLD,
  is_verified: false,
  has_cover: true,
  has_logo: true,
  distance_m: null,
  plan_price: 0,
  completed_recent: 10,
  has_services: true,
  ...over,
});

const ctx = (over: Partial<RankingContext> = {}): RankingContext => ({
  now: NOW,
  priorMean: 4.3,
  maxPlanPrice: 23_990,
  hasLocation: false,
  ...over,
});

const ids = (list: RankingCandidate[]) => list.map((c) => c.id);

describe('home-feed-ranking', () => {
  describe('haversineMeters', () => {
    const brasilia = { latitude: -15.7942, longitude: -47.8822 };

    it('mesmo ponto dá zero', () => {
      expect(haversineMeters(brasilia, brasilia)).toBe(0);
    });

    it('um grau de latitude dá cerca de 111,2 km', () => {
      const d = haversineMeters(brasilia, {
        latitude: brasilia.latitude + 1,
        longitude: brasilia.longitude,
      });
      expect(d).toBeGreaterThan(111_000);
      expect(d).toBeLessThan(111_400);
    });

    it('Brasília a São Paulo fica perto dos 870 km reais', () => {
      const d = haversineMeters(brasilia, {
        latitude: -23.5505,
        longitude: -46.6333,
      });
      expect(d).toBeGreaterThan(860_000);
      expect(d).toBeLessThan(880_000);
    });

    it('é simétrica e não gera NaN em antípodas', () => {
      const a = { latitude: 10, longitude: 20 };
      const b = { latitude: -10, longitude: -160 };
      expect(haversineMeters(a, b)).toBeCloseTo(haversineMeters(b, a), 6);
      expect(Number.isNaN(haversineMeters(a, b))).toBe(false);
    });
  });

  describe('computePriorMean', () => {
    it('sem negócio avaliado usa a nota de referência', () => {
      expect(computePriorMean(0, 0)).toBe(HOME_RANKING.ratingFallbackMean);
    });

    it('com poucos avaliados fica entre a média real e a referência', () => {
      const mean = computePriorMean(5, 2);
      expect(mean).toBeGreaterThan(HOME_RANKING.ratingFallbackMean);
      expect(mean).toBeLessThan(5);
    });

    it('com muitos avaliados converge para a média real', () => {
      expect(computePriorMean(4.8, 5_000)).toBeCloseTo(4.8, 1);
    });
  });

  describe('bayesianRating', () => {
    it('uma avaliação 5,0 vale menos que 200 avaliações 4,8', () => {
      expect(bayesianRating(5, 1, 4.3)).toBeLessThan(
        bayesianRating(4.8, 200, 4.3),
      );
    });

    it('sem avaliação vale exatamente a média geral', () => {
      expect(bayesianRating(0, 0, 4.3)).toBeCloseTo(4.3, 10);
    });
  });

  describe('sinais', () => {
    it('popularidade satura no teto e é logarítmica', () => {
      expect(popularitySignal(0)).toBe(0);
      expect(popularitySignal(HOME_RANKING.popularityCap)).toBeCloseTo(1, 10);
      expect(popularitySignal(HOME_RANKING.popularityCap * 10)).toBe(1);
      // os primeiros agendamentos pesam mais que os seguintes
      expect(popularitySignal(5) - popularitySignal(0)).toBeGreaterThan(
        popularitySignal(25) - popularitySignal(20),
      );
    });

    it('proximidade cai com a distância e é zero sem localização', () => {
      expect(proximitySignal(null)).toBe(0);
      expect(proximitySignal(0)).toBe(1);
      expect(proximitySignal(1_000)).toBeGreaterThan(proximitySignal(10_000));
      expect(proximitySignal(10_000)).toBeCloseTo(Math.exp(-1), 10);
    });

    it('plano pago tem piso e cresce com o preço; sem plano é zero', () => {
      expect(planSignal(0, 23_990)).toBe(0);
      expect(planSignal(4_990, 23_990)).toBeGreaterThanOrEqual(
        HOME_RANKING.planFloor,
      );
      expect(planSignal(23_990, 23_990)).toBe(1);
      expect(planSignal(4_990, 23_990)).toBeLessThan(
        planSignal(10_990, 23_990),
      );
    });

    it('plano sem referência de preço não quebra', () => {
      expect(planSignal(4_990, 0)).toBe(HOME_RANKING.planFloor);
    });

    it('negócio novo ganha exposição que zera depois da janela', () => {
      const fresh = new Date(NOW.getTime() - 1 * 86_400_000);
      const stale = new Date(
        NOW.getTime() - (HOME_RANKING.freshnessDays + 1) * 86_400_000,
      );
      expect(freshnessSignal(fresh, NOW)).toBeGreaterThan(0.9);
      expect(freshnessSignal(stale, NOW)).toBe(0);
    });
  });

  describe('recommendedScore', () => {
    it('fica sempre entre 0 e 1, com e sem localização', () => {
      const best = candidate({
        rating: 5,
        reviews_count: 500,
        plan_price: 23_990,
        completed_recent: 500,
        is_verified: true,
        distance_m: 0,
        created_at: NOW,
      });
      const worst = candidate({
        rating: 1,
        reviews_count: 500,
        has_cover: false,
        has_logo: false,
        completed_recent: 0,
        distance_m: 500_000,
      });
      for (const hasLocation of [true, false]) {
        const c = ctx({ hasLocation });
        expect(recommendedScore(best, c)).toBeLessThanOrEqual(1);
        expect(recommendedScore(worst, c)).toBeGreaterThanOrEqual(0);
        expect(recommendedScore(best, c)).toBeGreaterThan(
          recommendedScore(worst, c),
        );
      }
    });

    it('sem localização a distância é ignorada', () => {
      const near = candidate({ distance_m: 100 });
      const far = candidate({ distance_m: 90_000 });
      expect(recommendedScore(near, ctx())).toBe(recommendedScore(far, ctx()));
    });
  });

  describe('rankCandidates (recommended)', () => {
    it('plano pago vence um empate técnico', () => {
      const paid = candidate({ id: 'paid', plan_price: 4_990 });
      const free = candidate({ id: 'free' });
      expect(ids(rankCandidates([free, paid], ctx(), 'recommended'))).toEqual([
        'paid',
        'free',
      ]);
    });

    it('plano pago NÃO vence um negócio muito melhor (bônus limitado)', () => {
      const paidMediocre = candidate({
        id: 'paid',
        plan_price: 4_990,
        rating: 3.6,
        reviews_count: 8,
        completed_recent: 1,
      });
      const freeGreat = candidate({
        id: 'free',
        rating: 4.9,
        reviews_count: 150,
        completed_recent: 35,
      });
      expect(
        ids(rankCandidates([paidMediocre, freeGreat], ctx(), 'recommended')),
      ).toEqual(['free', 'paid']);
    });

    it('com localização, perto vence longe quando o resto é igual', () => {
      const near = candidate({ id: 'near', distance_m: 800 });
      const far = candidate({ id: 'far', distance_m: 35_000 });
      expect(
        ids(
          rankCandidates(
            [far, near],
            ctx({ hasLocation: true }),
            'recommended',
          ),
        ),
      ).toEqual(['near', 'far']);
    });

    it('negócio sem avaliação não vai para o fim: fica na média geral', () => {
      const brandNew = candidate({
        id: 'new',
        rating: 0,
        reviews_count: 0,
        completed_recent: 0,
        created_at: NOW,
      });
      const poor = candidate({
        id: 'poor',
        rating: 3,
        reviews_count: 25,
        completed_recent: 0,
      });
      expect(
        ids(rankCandidates([poor, brandNew], ctx(), 'recommended')),
      ).toEqual(['new', 'poor']);
    });

    it('perfil sem capa nem logo perde para perfil completo', () => {
      const complete = candidate({ id: 'complete', is_verified: true });
      const bare = candidate({ id: 'bare', has_cover: false, has_logo: false });
      expect(
        ids(rankCandidates([bare, complete], ctx(), 'recommended')),
      ).toEqual(['complete', 'bare']);
    });

    it('negócio sem serviço ativo vai para o fim mesmo sendo o melhor', () => {
      const unbookable = candidate({
        id: 'unbookable',
        rating: 5,
        reviews_count: 300,
        plan_price: 23_990,
        has_services: false,
      });
      const ok = candidate({ id: 'ok', rating: 3.5, reviews_count: 4 });
      for (const sort of ['recommended', 'rating', 'nearby'] as const) {
        const list = rankCandidates(
          [unbookable, ok],
          ctx({ hasLocation: true }),
          sort,
        );
        expect(ids(list)).toEqual(['ok', 'unbookable']);
      }
    });
  });

  describe('rankCandidates (rating)', () => {
    it('ordena pela nota suavizada, não pela nota crua', () => {
      const lucky = candidate({ id: 'lucky', rating: 5, reviews_count: 1 });
      const proven = candidate({
        id: 'proven',
        rating: 4.8,
        reviews_count: 200,
      });
      expect(ids(rankCandidates([lucky, proven], ctx(), 'rating'))).toEqual([
        'proven',
        'lucky',
      ]);
    });

    it('plano pago não interfere na ordenação por nota', () => {
      const paid = candidate({ id: 'paid', rating: 4.0, plan_price: 23_990 });
      const better = candidate({ id: 'better', rating: 4.6 });
      expect(ids(rankCandidates([paid, better], ctx(), 'rating'))).toEqual([
        'better',
        'paid',
      ]);
    });
  });

  describe('rankCandidates (nearby)', () => {
    it('ordena por distância e desempata pelo score', () => {
      const a = candidate({ id: 'a', distance_m: 3_000, rating: 4.0 });
      const b = candidate({ id: 'b', distance_m: 1_000 });
      const c = candidate({ id: 'c', distance_m: 3_000, rating: 4.9 });
      expect(
        ids(rankCandidates([a, b, c], ctx({ hasLocation: true }), 'nearby')),
      ).toEqual(['b', 'c', 'a']);
    });
  });

  describe('determinismo', () => {
    it('empate total fecha por id, em qualquer ordem de entrada', () => {
      const list = ['d', 'b', 'a', 'c'].map((id) => candidate({ id }));
      const forward = ids(rankCandidates(list, ctx(), 'recommended'));
      const reversed = ids(
        rankCandidates([...list].reverse(), ctx(), 'recommended'),
      );
      expect(forward).toEqual(['a', 'b', 'c', 'd']);
      expect(reversed).toEqual(forward);
    });

    it('não altera o array recebido', () => {
      const list = [candidate({ id: 'z' }), candidate({ id: 'a' })];
      rankCandidates(list, ctx(), 'recommended');
      expect(ids(list)).toEqual(['z', 'a']);
    });

    it('lista vazia devolve lista vazia', () => {
      expect(rankCandidates([], ctx(), 'recommended')).toEqual([]);
    });
  });
});
