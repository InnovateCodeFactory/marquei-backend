import { PrismaService } from '@app/shared';
import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';

export const PHONE_REQUIRED_CODE = 'PHONE_REQUIRED';

/**
 * Conta criada por login social entra sem telefone. Quem não tem telefone não
 * agenda nem entra em lista de espera: o profissional precisa de um contato.
 * Contas de e-mail e senha não são afetadas (o cadastro já exige telefone).
 */
@Injectable()
export class RequireCustomerPhoneGuard implements CanActivate {
  constructor(private readonly prisma: PrismaService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest();
    const userId: string | undefined = req.user?.id;
    if (!userId) throw new UnauthorizedException('Usuário não autenticado.');

    const user = await this.prisma.user.findFirst({
      where: { id: userId, user_type: 'CUSTOMER' },
      select: {
        identities: { select: { id: true }, take: 1 },
        person: { select: { phone: true } },
      },
    });
    const isSocial = !!user && user.identities.length > 0;
    if (isSocial && !user.person?.phone) {
      throw new ForbiddenException({
        code: PHONE_REQUIRED_CODE,
        message: 'Confirme seu telefone para continuar.',
      });
    }
    return true;
  }
}
