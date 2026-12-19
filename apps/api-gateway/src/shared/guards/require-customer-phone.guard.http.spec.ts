import { PrismaService } from '@app/shared';
import { Controller, Get, INestApplication, UseGuards } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import * as request from 'supertest';
import { RequireCustomerPhoneGuard } from './require-customer-phone.guard';

/**
 * O guard entra por `@UseGuards(Classe)` sem constar como provider: o Nest o instancia no módulo da rota.
 * Prova, por HTTP, que isso funciona com só o PrismaService disponível (global no app real).
 */
@Controller('rota')
class DummyController {
  @Get('agendar')
  @UseGuards(RequireCustomerPhoneGuard)
  agendar() {
    return { ok: true };
  }
}

describe('RequireCustomerPhoneGuard por HTTP', () => {
  let app: INestApplication;
  let user: any;
  let userId: string | undefined = 'u1';

  beforeAll(async () => {
    const mod = await Test.createTestingModule({
      controllers: [DummyController],
      providers: [
        {
          provide: PrismaService,
          useValue: { user: { findFirst: async () => user } },
        },
      ],
    }).compile();
    app = mod.createNestApplication();
    app.use((req: any, _res: any, next: any) => {
      req.user = userId ? { id: userId } : undefined;
      next();
    });
    await app.init();
  });
  afterAll(async () => app.close());

  it('conta social sem telefone recebe 403 com code PHONE_REQUIRED', async () => {
    user = { identities: [{ id: 'i1' }], person: { phone: null } };
    const res = await request(app.getHttpServer()).get('/rota/agendar');
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('PHONE_REQUIRED');
  });

  it('conta social com telefone passa', async () => {
    user = { identities: [{ id: 'i1' }], person: { phone: '11987654321' } };
    expect(
      (await request(app.getHttpServer()).get('/rota/agendar')).status,
    ).toBe(200);
  });

  it('conta de e-mail e senha sem telefone não é afetada', async () => {
    user = { identities: [], person: { phone: null } };
    expect(
      (await request(app.getHttpServer()).get('/rota/agendar')).status,
    ).toBe(200);
  });

  it('sem usuário autenticado recebe 401', async () => {
    userId = undefined;
    expect(
      (await request(app.getHttpServer()).get('/rota/agendar')).status,
    ).toBe(401);
    userId = 'u1';
  });
});
