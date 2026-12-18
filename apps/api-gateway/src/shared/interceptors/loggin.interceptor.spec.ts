import { ExecutionContext } from '@nestjs/common';
import { lastValueFrom, of } from 'rxjs';
import { LoggingInterceptor } from './loggin.interceptor';

const run = async (url: string, body: Record<string, unknown>) => {
  const publishToQueue = jest.fn().mockResolvedValue(undefined);
  const interceptor = new LoggingInterceptor({ publishToQueue } as never);
  const req = {
    method: 'POST',
    originalUrl: url,
    url,
    body,
    query: {},
    headers: {},
  };
  const res = { statusCode: 200 };
  const ctx = {
    getType: () => 'http',
    switchToHttp: () => ({ getRequest: () => req, getResponse: () => res }),
  } as unknown as ExecutionContext;
  await lastValueFrom(
    interceptor.intercept(ctx, { handle: () => of({ ok: true }) }),
  );
  // finalize roda de forma assíncrona
  await new Promise((resolve) => setImmediate(resolve));
  return publishToQueue;
};

describe('LoggingInterceptor: corpo que não pode ir para a tabela Logs', () => {
  it.each([
    ['/api/webhooks/revenuecat', { event: { app_user_id: 'u1', price: 49.9 } }],
    ['/api/webhooks/stripe', { id: 'evt_1' }],
    ['/api/client/business/home-feed', { latitude: -15.79, longitude: -47.88 }],
  ])('%s não é gravado', async (url, body) => {
    const publish = await run(url, body);
    expect(publish).not.toHaveBeenCalled();
  });

  it('controle: uma rota comum continua sendo gravada', async () => {
    const publish = await run('/api/client/auth/login', { email: 'a@b.com' });
    expect(publish).toHaveBeenCalled();
  });
});
