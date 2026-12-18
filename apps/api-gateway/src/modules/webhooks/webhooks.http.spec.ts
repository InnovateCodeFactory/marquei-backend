import { ResponseHandlerService } from '@app/shared/services';
import { RmqService } from '@app/shared/modules/rmq/rmq.service';
import { INestApplication } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import * as request from 'supertest';
import { CsrfGuard } from '../../shared/guards/csrf.guard';
import { WebhooksController } from './webhooks.controller';

const SECRET = 'rc-segredo-http-0123456789';
const EVENT = { event: { id: 'evt-http-1', type: 'RENEWAL' } };

/**
 * Controller real, guard do RevenueCat real e o CsrfGuard global real; só a
 * fila e o ResponseHandler são falsos. Prova de ponta a ponta que requisição
 * sem credencial válida não chega ao handler nem à fila (D1) e que o Stripe
 * está desativado (D2).
 */
describe('Webhooks via HTTP (D1, D2)', () => {
  let app: INestApplication;
  const publishToQueue = jest.fn();

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          ignoreEnvFile: true,
          load: [
            () => ({
              REVENUE_CAT_BEARER_TOKEN: SECRET,
              WEB_APP_ORIGINS: 'https://app.marquei.app.br',
            }),
          ],
        }),
      ],
      controllers: [WebhooksController],
      providers: [
        { provide: APP_GUARD, useClass: CsrfGuard },
        { provide: RmqService, useValue: { publishToQueue } },
        {
          provide: ResponseHandlerService,
          useValue: {
            handle: async ({
              method,
              res,
            }: {
              method: () => Promise<unknown>;
              res: { status: (n: number) => { json: (b: unknown) => void } };
            }) => {
              await method();
              res.status(200).json({ success: true });
            },
          },
        },
      ],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });

  beforeEach(() => publishToQueue.mockClear());

  afterAll(async () => {
    await app.close();
  });

  const post = (path: string) =>
    request(app.getHttpServer()).post(path).send(EVENT);

  describe('RevenueCat', () => {
    it.each([
      ['sem Authorization', undefined],
      ['segredo errado', 'Bearer errado'],
      ['só Bearer', 'Bearer'],
      ['esquema Basic', `Basic ${SECRET}`],
    ])('%s: 401 e nada vai para a fila', async (_label, authorization) => {
      const req = post('/webhooks/revenuecat');
      if (authorization) req.set('Authorization', authorization);
      await req.expect(401);
      expect(publishToQueue).not.toHaveBeenCalled();
    });

    it.each([
      ['segredo puro', SECRET],
      ['Bearer com o segredo', `Bearer ${SECRET}`],
    ])('%s: 200 e o evento vai para a fila uma vez', async (_l, header) => {
      await post('/webhooks/revenuecat')
        .set('Authorization', header)
        .expect(200);
      expect(publishToQueue).toHaveBeenCalledTimes(1);
      expect(publishToQueue.mock.calls[0][0].payload).toEqual(EVENT);
    });

    it('o CsrfGuard global não bloqueia o POST legítimo (sem cookie, sem Origin)', async () => {
      await post('/webhooks/revenuecat')
        .set('Authorization', SECRET)
        .expect(200);
    });
  });

  describe('Stripe desativado', () => {
    it.each([
      ['sem assinatura', {}],
      ['com assinatura falsa', { 'stripe-signature': 't=1,v1=abc' }],
    ])('%s: 410 e nada vai para a fila', async (_label, headers) => {
      await post('/webhooks/stripe').set(headers).expect(410);
      expect(publishToQueue).not.toHaveBeenCalled();
    });

    it('a rota de sucesso do Stripe não existe mais', async () => {
      await request(app.getHttpServer())
        .get('/webhooks/stripe/success')
        .expect(404);
    });
  });
});
