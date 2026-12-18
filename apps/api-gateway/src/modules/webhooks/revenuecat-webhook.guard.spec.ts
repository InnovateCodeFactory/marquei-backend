import { ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { RevenueCatWebhookGuard } from './revenuecat-webhook.guard';

const SECRET = 'rc-segredo-de-teste-0123456789';

const contextWith = (
  headers: Record<string, string | string[] | undefined>,
  type = 'http',
) =>
  ({
    getType: () => type,
    switchToHttp: () => ({ getRequest: () => ({ headers }) }),
  }) as unknown as ExecutionContext;

const guardWith = (secret: unknown) =>
  new RevenueCatWebhookGuard({ get: () => secret } as never);

describe('RevenueCatWebhookGuard (D1)', () => {
  describe('aceita', () => {
    it.each([
      ['segredo puro', SECRET],
      ['Bearer com o segredo', `Bearer ${SECRET}`],
      ['espaços nas pontas', `  ${SECRET}  `],
    ])('%s', (_label, header) => {
      expect(
        guardWith(SECRET).canActivate(contextWith({ authorization: header })),
      ).toBe(true);
    });

    it('segredo cadastrado já com o prefixo Bearer no painel e no ambiente', () => {
      const guard = guardWith(`Bearer ${SECRET}`);
      expect(
        guard.canActivate(contextWith({ authorization: `Bearer ${SECRET}` })),
      ).toBe(true);
    });
  });

  describe('recusa com 401', () => {
    it.each([
      ['sem cabeçalho', {}],
      ['cabeçalho vazio', { authorization: '' }],
      ['só espaços', { authorization: '   ' }],
      ['segredo errado', { authorization: 'outro-segredo' }],
      ['Bearer com segredo errado', { authorization: 'Bearer outro-segredo' }],
      ['prefixo parcial do segredo', { authorization: SECRET.slice(0, -1) }],
      ['segredo com sufixo a mais', { authorization: `${SECRET}x` }],
      ['esquema Basic com o segredo', { authorization: `Basic ${SECRET}` }],
      ['só a palavra Bearer', { authorization: 'Bearer' }],
      ['Bearer sem espaço', { authorization: `Bearer${SECRET}` }],
      ['segredo em outro cabeçalho', { 'x-api-key': SECRET }],
    ])('%s', (_label, headers) => {
      expect(() => guardWith(SECRET).canActivate(contextWith(headers))).toThrow(
        UnauthorizedException,
      );
    });

    it('cabeçalho repetido usa o primeiro valor', () => {
      expect(() =>
        guardWith(SECRET).canActivate(
          contextWith({ authorization: ['errado', `Bearer ${SECRET}`] }),
        ),
      ).toThrow(UnauthorizedException);
    });
  });

  describe('falha fechada', () => {
    it.each([
      ['undefined', undefined],
      ['vazio', ''],
      ['só espaços', '   '],
      ['não string', 123],
    ])(
      'segredo %s no ambiente recusa até quem manda cabeçalho vazio',
      (_l, secret) => {
        for (const authorization of ['', 'Bearer ', 'Bearer', 'undefined']) {
          expect(() =>
            guardWith(secret).canActivate(contextWith({ authorization })),
          ).toThrow(UnauthorizedException);
        }
      },
    );

    it('contexto que não é HTTP é negado, nunca liberado', () => {
      expect(guardWith(SECRET).canActivate(contextWith({}, 'rpc'))).toBe(false);
    });
  });

  it('com flood de recusas, loga no máximo um aviso por intervalo e conta as recusas', () => {
    const start = 1_800_000_000_000;
    const now = jest.spyOn(Date, 'now').mockReturnValue(start);
    const guard = guardWith(SECRET);
    const warn = jest
      .spyOn(
        (guard as unknown as { logger: { warn: (message: string) => void } })
          .logger,
        'warn',
      )
      .mockImplementation(() => undefined);
    for (let i = 0; i < 50; i++) {
      expect(() => guard.canActivate(contextWith({}))).toThrow(
        UnauthorizedException,
      );
    }
    expect(warn).toHaveBeenCalledTimes(1);
    now.mockReturnValue(start + 10_001);
    expect(() => guard.canActivate(contextWith({}))).toThrow(
      UnauthorizedException,
    );
    expect(warn).toHaveBeenCalledTimes(2);
    expect(String(warn.mock.calls[1][0])).toContain('50 recusa(s)');
    now.mockRestore();
  });

  it('não escreve o valor do cabeçalho no log', () => {
    const guard = guardWith(SECRET);
    const warn = jest
      .spyOn(
        (guard as unknown as { logger: { warn: (message: string) => void } })
          .logger,
        'warn',
      )
      .mockImplementation(() => undefined);
    expect(() =>
      guard.canActivate(contextWith({ authorization: `Bearer ${SECRET}x` })),
    ).toThrow(UnauthorizedException);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).not.toContain(SECRET);
  });
});
