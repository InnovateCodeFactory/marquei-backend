import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { Request } from 'express';
import {
  ACCESS_TOKEN_COOKIE,
  CSRF_TOKEN_COOKIE,
  REFRESH_TOKEN_COOKIE,
  getCookieValue,
} from '@app/shared/utils/cookies';
import { IS_PUBLIC_KEY } from '@app/shared/decorators/isPublic.decorator';
import {
  AllowedWebOrigins,
  isAllowedWebOrigin,
  parseAllowedWebOrigins,
} from '@app/shared/utils/web-origins';

@Injectable()
export class CsrfGuard implements CanActivate {
  private readonly allowedWebOrigins: AllowedWebOrigins;

  constructor(
    private readonly reflector: Reflector,
    configService?: ConfigService,
  ) {
    this.allowedWebOrigins = parseAllowedWebOrigins(
      configService?.get<string>('WEB_APP_ORIGINS'),
    );
  }

  canActivate(context: ExecutionContext): boolean {
    if (context.getType() !== 'http') return true;

    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getClass(),
      context.getHandler(),
    ]);
    if (isPublic) return true;

    const req = context.switchToHttp().getRequest<Request>();
    const method = (req.method || '').toUpperCase();
    if (['GET', 'HEAD', 'OPTIONS'].includes(method)) return true;

    if (!this.isWebClient(req)) return true;

    const accessToken = getCookieValue(req, ACCESS_TOKEN_COOKIE);
    const refreshToken = getCookieValue(req, REFRESH_TOKEN_COOKIE);
    if (!accessToken && !refreshToken) return true;

    const csrfCookie = getCookieValue(req, CSRF_TOKEN_COOKIE);
    const csrfHeader = this.getCsrfHeader(req);

    // Double-submit: se o web mandou o header, ele precisa bater com o cookie.
    if (csrfHeader) {
      if (!csrfCookie || csrfCookie !== csrfHeader) {
        throw new ForbiddenException('Invalid CSRF token');
      }
      return true;
    }

    // Sem header: com a API (api.marquei.app.br) e o web (sistema.marquei.app.br)
    // em hosts diferentes e WEB_COOKIE_DOMAIN vazio, o cookie CSRF fica restrito ao
    // host da API e o JavaScript do web nao consegue le-lo. Nesse caso a protecao
    // vem da validacao de Origin/Referer contra a mesma allowlist do CORS
    // (WEB_APP_ORIGINS): um site de terceiro sempre envia a propria origem.
    if (this.hasAllowedOrigin(req)) return true;

    throw new ForbiddenException('Invalid CSRF token');
  }

  private hasAllowedOrigin(req: Request): boolean {
    if (this.allowedWebOrigins.origins.size === 0) return false;

    const origin = req.headers['origin'];
    const originValue = Array.isArray(origin) ? origin[0] : origin;
    if (originValue && originValue !== 'null') {
      return isAllowedWebOrigin(originValue, this.allowedWebOrigins);
    }

    // Alguns navegadores omitem Origin em certos POSTs same-origin: usa o Referer.
    const referer = req.headers['referer'];
    const refererValue = Array.isArray(referer) ? referer[0] : referer;
    if (!refererValue) return false;
    try {
      return isAllowedWebOrigin(
        new URL(refererValue).origin,
        this.allowedWebOrigins,
      );
    } catch {
      return false;
    }
  }

  private getCsrfHeader(req: Request): string | undefined {
    const header =
      (req.headers['x-csrf-token'] as string | string[] | undefined) ||
      (req.headers['x-xsrf-token'] as string | string[] | undefined);
    if (Array.isArray(header)) return header[0];
    return header?.trim() || undefined;
  }

  private isWebClient(req: Request): boolean {
    const header = req.headers['x-client-platform'];
    if (Array.isArray(header)) {
      return header.some((value) => value.toLowerCase() === 'web');
    }
    return header?.toLowerCase() === 'web';
  }
}
