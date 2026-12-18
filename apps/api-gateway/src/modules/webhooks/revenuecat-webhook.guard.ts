import { EnvSchemaType } from '@app/shared/environment';
import {
  CanActivate,
  ExecutionContext,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, timingSafeEqual } from 'node:crypto';

/** SHA-256 de tamanho fixo: `timingSafeEqual` exige buffers iguais e assim o tamanho do segredo não vaza. */
const digest = (value: string) => createHash('sha256').update(value).digest();

const REJECTION_LOG_INTERVAL_MS = 10_000;

const safeEqual = (a: string, b: string) =>
  timingSafeEqual(digest(a), digest(b));

/**
 * Autentica o webhook do RevenueCat.
 *
 * O RevenueCat envia, no cabeçalho `Authorization`, exatamente o texto que foi
 * cadastrado no painel (Integrations > Webhooks > Authorization header value).
 * Esse texto pode ser só o segredo ou `Bearer <segredo>`, então os dois formatos
 * são aceitos, sempre comparados com `REVENUE_CAT_BEARER_TOKEN` em tempo
 * constante. Qualquer outra coisa (sem cabeçalho, segredo errado, esquema
 * diferente de Bearer) é 401, e a rota nunca chega ao handler.
 *
 * Falha fechada: contexto que não é HTTP e segredo ausente ou vazio negam.
 */
@Injectable()
export class RevenueCatWebhookGuard implements CanActivate {
  private readonly logger = new Logger(RevenueCatWebhookGuard.name);
  private rejected = 0;
  private lastLogAt = 0;

  constructor(private readonly config: ConfigService<EnvSchemaType>) {}

  /**
   * A rota é pública e sem throttle: um scanner geraria um aviso por requisição.
   * Loga no máximo um aviso a cada 10 s, com a contagem do intervalo. Nunca
   * escreve o valor do cabeçalho (pode ser um segredo quase certo).
   */
  private logRejection(reason: string) {
    this.rejected += 1;
    const now = Date.now();
    if (now - this.lastLogAt < REJECTION_LOG_INTERVAL_MS) return;
    this.logger.warn(
      `Webhook do RevenueCat recusado (${reason}); ${this.rejected} recusa(s) desde o último aviso`,
    );
    this.rejected = 0;
    this.lastLogAt = now;
  }

  canActivate(context: ExecutionContext): boolean {
    if (context.getType() !== 'http') return false;

    const expected = this.config.get('REVENUE_CAT_BEARER_TOKEN');
    if (typeof expected !== 'string' || expected.trim() === '') {
      this.logger.error(
        'REVENUE_CAT_BEARER_TOKEN ausente ou vazio: webhook do RevenueCat recusado',
      );
      throw new UnauthorizedException('Invalid RevenueCat token');
    }

    const req = context.switchToHttp().getRequest<{
      headers?: Record<string, string | string[] | undefined>;
    }>();
    const raw = req.headers?.authorization;
    const header = (Array.isArray(raw) ? raw[0] : raw)?.trim() ?? '';

    const secret = expected.trim();
    // Os dois comparam sempre, sem curto-circuito, para o tempo não revelar qual formato acertou.
    const plain = safeEqual(header, secret);
    const bearer = safeEqual(header, `Bearer ${secret}`);

    if (header === '' || !(plain || bearer)) {
      this.logRejection(
        header === '' ? 'sem Authorization' : 'Authorization inválido',
      );
      throw new UnauthorizedException('Invalid RevenueCat token');
    }
    return true;
  }
}
