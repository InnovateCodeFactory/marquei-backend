import { GoneException, Logger } from '@nestjs/common';
import { RevenueCatWebhookGuard } from './revenuecat-webhook.guard';
import { WebhooksController } from './webhooks.controller';

const build = () => {
  const publishToQueue = jest.fn().mockResolvedValue(undefined);
  const responseHandler = {
    handle: jest.fn(async ({ method }: { method: () => Promise<unknown> }) => {
      await method();
    }),
  };
  const controller = new WebhooksController(
    responseHandler as never,
    { publishToQueue } as never,
  );
  return { controller, publishToQueue, responseHandler };
};

const guardsOf = (handler: (...args: never[]) => unknown): unknown[] =>
  Reflect.getMetadata('__guards__', handler) ?? [];

describe('WebhooksController', () => {
  describe('Stripe desativado (D2)', () => {
    it('responde 410 e nunca publica na fila de pagamento', () => {
      const { controller, publishToQueue } = build();
      expect(() => controller.handleStripeWebhook()).toThrow(GoneException);
      expect(publishToQueue).not.toHaveBeenCalled();
    });

    it('a rota não recebe corpo nem cabeçalho: não há como alcançar a fila', () => {
      const { controller } = build();
      expect(controller.handleStripeWebhook.length).toBe(0);
    });
  });

  describe('RevenueCat', () => {
    it('a rota está protegida pelo RevenueCatWebhookGuard', () => {
      expect(
        guardsOf(WebhooksController.prototype.handleRevenueCatWebhook),
      ).toContain(RevenueCatWebhookGuard);
    });

    it('publica o corpo na fila do handler quando o guard deixa passar', async () => {
      const { controller, publishToQueue } = build();
      const body = { event: { id: 'evt-1', type: 'RENEWAL' } };
      await controller.handleRevenueCatWebhook({} as never, {} as never, body);
      expect(publishToQueue).toHaveBeenCalledTimes(1);
      expect(publishToQueue.mock.calls[0][0].payload).toBe(body);
    });

    it('loga só tipo e id do evento, nunca o corpo', async () => {
      const { controller } = build();
      const log = jest
        .spyOn(Logger.prototype, 'log')
        .mockImplementation(() => undefined);
      await controller.handleRevenueCatWebhook({} as never, {} as never, {
        event: {
          id: 'evt-9',
          type: 'CANCELLATION',
          app_user_id: 'usuario-secreto',
          price: 49.9,
        },
      });
      const text = log.mock.calls.map((call) => String(call[0])).join('\n');
      expect(text).toContain('CANCELLATION');
      expect(text).toContain('evt-9');
      expect(text).not.toContain('usuario-secreto');
      expect(text).not.toContain('49.9');
      log.mockRestore();
    });

    it('corpo sem event não derruba o log', async () => {
      const { controller } = build();
      await expect(
        controller.handleRevenueCatWebhook({} as never, {} as never, {}),
      ).resolves.toBeUndefined();
    });
  });

  it('toda rota do controller (qualquer método) ou tem guard ou está desativada, e a lista é fechada', () => {
    const proto = WebhooksController.prototype;
    const posts = Object.getOwnPropertyNames(proto).filter(
      (name) =>
        name !== 'constructor' &&
        Reflect.getMetadata('path', proto[name as keyof typeof proto]) !==
          undefined,
    );
    expect(posts.sort()).toEqual([
      'handleRevenueCatWebhook',
      'handleStripeWebhook',
    ]);
    for (const name of posts) {
      const handler = proto[name as keyof typeof proto] as (
        ...args: never[]
      ) => unknown;
      const guarded = guardsOf(handler).length > 0;
      const disabled = name === 'handleStripeWebhook';
      expect(guarded || disabled).toBe(true);
    }
  });
});
