import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { CsrfGuard } from './csrf.guard';

const ORIGINS =
  'https://sistema.marquei.app.br,https://app.marquei.app.br,http://localhost:5173';

function build(origins: string | null = ORIGINS, isPublic = false) {
  const reflector = {
    getAllAndOverride: jest.fn().mockReturnValue(isPublic),
  } as unknown as Reflector;
  const config = {
    get: (key: string) =>
      key === 'WEB_APP_ORIGINS' ? (origins ?? undefined) : undefined,
  } as unknown as ConfigService;
  return new CsrfGuard(reflector, config);
}

function ctx(req: {
  method?: string;
  headers?: Record<string, string>;
}): ExecutionContext {
  const request = { method: 'POST', headers: {}, ...req };
  return {
    getType: () => 'http',
    getClass: () => class {},
    getHandler: () => () => undefined,
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
}

const web = { 'x-client-platform': 'web' };
const session = { cookie: 'marquei_access_token=jwt; marquei_csrf_token=abc' };

describe('CsrfGuard', () => {
  it('nao interfere em GET, rotas publicas e clientes que nao sao web (mobile)', () => {
    expect(
      build().canActivate(
        ctx({ method: 'GET', headers: { ...web, ...session } }),
      ),
    ).toBe(true);
    expect(
      build(ORIGINS, true).canActivate(
        ctx({ headers: { ...web, ...session } }),
      ),
    ).toBe(true);
    expect(build().canActivate(ctx({ headers: { ...session } }))).toBe(true);
  });

  it('nao exige CSRF quando nao ha sessao por cookie', () => {
    expect(build().canActivate(ctx({ headers: { ...web } }))).toBe(true);
  });

  describe('header x-csrf-token enviado', () => {
    it('aceita quando bate com o cookie', () => {
      const headers = { ...web, ...session, 'x-csrf-token': 'abc' };
      expect(build().canActivate(ctx({ headers }))).toBe(true);
    });

    it('rejeita quando e diferente do cookie, mesmo com origem permitida', () => {
      const headers = {
        ...web,
        ...session,
        'x-csrf-token': 'outro',
        origin: 'https://sistema.marquei.app.br',
      };
      expect(() => build().canActivate(ctx({ headers }))).toThrow(
        ForbiddenException,
      );
    });

    it('rejeita quando o cookie CSRF nao existe', () => {
      const headers = {
        ...web,
        cookie: 'marquei_access_token=jwt',
        'x-csrf-token': 'abc',
        origin: 'https://sistema.marquei.app.br',
      };
      expect(() => build().canActivate(ctx({ headers }))).toThrow(
        ForbiddenException,
      );
    });
  });

  describe('sem header (cookie CSRF ilegivel entre subdominios)', () => {
    it('aceita POST do web vindo de uma origem da allowlist (o caso do 403 em cancelar)', () => {
      const headers = {
        ...web,
        cookie: 'marquei_access_token=jwt; marquei_csrf_token=abc',
        origin: 'https://sistema.marquei.app.br',
      };
      expect(build().canActivate(ctx({ headers }))).toBe(true);
    });

    it('aceita origem pelo host listado e por Referer quando Origin vem ausente', () => {
      expect(
        build().canActivate(
          ctx({
            headers: {
              ...web,
              ...session,
              referer: 'https://app.marquei.app.br/agenda?x=1',
            },
          }),
        ),
      ).toBe(true);
    });

    it('rejeita origem de terceiro (ataque CSRF)', () => {
      const headers = { ...web, ...session, origin: 'https://evil.example' };
      expect(() => build().canActivate(ctx({ headers }))).toThrow(
        ForbiddenException,
      );
    });

    it('rejeita subdominio parecido que nao esta na lista', () => {
      const headers = {
        ...web,
        ...session,
        origin: 'https://sistema.marquei.app.br.evil.example',
      };
      expect(() => build().canActivate(ctx({ headers }))).toThrow(
        ForbiddenException,
      );
    });

    it('rejeita Origin "null", Referer externo e ausencia de ambos', () => {
      expect(() =>
        build().canActivate(
          ctx({ headers: { ...web, ...session, origin: 'null' } }),
        ),
      ).toThrow(ForbiddenException);
      expect(() =>
        build().canActivate(
          ctx({
            headers: { ...web, ...session, referer: 'https://evil.example/x' },
          }),
        ),
      ).toThrow(ForbiddenException);
      expect(() =>
        build().canActivate(ctx({ headers: { ...web, ...session } })),
      ).toThrow(ForbiddenException);
    });

    it('com WEB_APP_ORIGINS vazio nao libera nada (fail-closed)', () => {
      const headers = {
        ...web,
        ...session,
        origin: 'https://sistema.marquei.app.br',
      };
      expect(() => build('').canActivate(ctx({ headers }))).toThrow(
        ForbiddenException,
      );
      expect(() => build(null).canActivate(ctx({ headers }))).toThrow(
        ForbiddenException,
      );
    });
  });
});
