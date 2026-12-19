import {
  ExecutionContext,
  ForbiddenException,
  UnauthorizedException,
} from '@nestjs/common';
import { RequireCustomerPhoneGuard } from './require-customer-phone.guard';

const ctx = (user?: { id: string }): ExecutionContext =>
  ({
    switchToHttp: () => ({ getRequest: () => ({ user }) }),
  }) as unknown as ExecutionContext;

const guardWith = (row: any) =>
  new RequireCustomerPhoneGuard({
    user: { findFirst: jest.fn().mockResolvedValue(row) },
  } as any);

describe('RequireCustomerPhoneGuard (telefone obrigatório da conta social)', () => {
  it('recusa conta social sem telefone com código estável', async () => {
    const g = guardWith({
      identities: [{ id: 'i1' }],
      person: { phone: null },
    });
    await expect(g.canActivate(ctx({ id: 'u1' }))).rejects.toMatchObject({
      status: 403,
      response: { code: 'PHONE_REQUIRED' },
    });
    await expect(g.canActivate(ctx({ id: 'u1' }))).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('deixa passar conta social com telefone', async () => {
    const g = guardWith({
      identities: [{ id: 'i1' }],
      person: { phone: '61999999999' },
    });
    await expect(g.canActivate(ctx({ id: 'u1' }))).resolves.toBe(true);
  });

  it('não afeta conta de e-mail e senha, mesmo sem telefone', async () => {
    const g = guardWith({ identities: [], person: { phone: null } });
    await expect(g.canActivate(ctx({ id: 'u1' }))).resolves.toBe(true);
  });

  it('sem usuário autenticado, 401', async () => {
    const g = guardWith(null);
    await expect(g.canActivate(ctx())).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });
});
