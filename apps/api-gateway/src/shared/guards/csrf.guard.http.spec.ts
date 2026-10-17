import { Controller, INestApplication, Post } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import * as request from 'supertest';
import { CsrfGuard } from './csrf.guard';

@Controller('professional/appointments')
class FakeAppointmentsController {
  @Post('cancel-appointment')
  cancel() {
    return { canceled: true };
  }
}

const SESSION =
  'marquei_access_token=jwt; marquei_refresh_token=r; marquei_csrf_token=abc';

describe('CsrfGuard via HTTP (cancelar agendamento pelo web)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          ignoreEnvFile: true,
          load: [
            () => ({
              WEB_APP_ORIGINS:
                'https://sistema.marquei.app.br,https://app.marquei.app.br',
            }),
          ],
        }),
      ],
      controllers: [FakeAppointmentsController],
      providers: [{ provide: APP_GUARD, useClass: CsrfGuard }],
    }).compile();

    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  const post = () =>
    request(app.getHttpServer())
      .post('/professional/appointments/cancel-appointment')
      .set('x-client-platform', 'web')
      .set('Cookie', SESSION);

  it('web em outro subdominio, sem conseguir ler o cookie CSRF (sem header): 201', async () => {
    await post()
      .set('Origin', 'https://sistema.marquei.app.br')
      .send({ appointment_id: 'x' })
      .expect(201);
  });

  it('com header igual ao cookie: 201', async () => {
    await post()
      .set('Origin', 'https://sistema.marquei.app.br')
      .set('x-csrf-token', 'abc')
      .send({})
      .expect(201);
  });

  it('com header diferente do cookie: 403', async () => {
    await post()
      .set('Origin', 'https://sistema.marquei.app.br')
      .set('x-csrf-token', 'errado')
      .send({})
      .expect(403);
  });

  it('origem de terceiro, sem header: 403 (CSRF continua barrado)', async () => {
    const res = await post().set('Origin', 'https://evil.example').send({});
    expect(res.status).toBe(403);
    expect(res.body.message).toBe('Invalid CSRF token');
  });

  it('app mobile (sem x-client-platform web) segue sem exigir CSRF', async () => {
    await request(app.getHttpServer())
      .post('/professional/appointments/cancel-appointment')
      .set('Cookie', SESSION)
      .send({})
      .expect(201);
  });
});
