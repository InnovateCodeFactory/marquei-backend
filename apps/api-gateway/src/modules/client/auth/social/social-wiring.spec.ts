import { PrismaService } from '@app/shared';
import { RedisService } from '@app/shared/modules/redis/redis.service';
import { RmqService } from '@app/shared/modules/rmq/rmq.service';
import {
  FileSystemService,
  HashingService,
  ResponseHandlerService,
  TokenService,
} from '@app/shared/services';
import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import {
  MailValidationService,
  WhatsAppValidationService,
} from '../../../../shared/services';
import { ProfileModule } from '../../profile/profile.module';
import { AppleTokenRevoker, SocialAccountRepository } from './ports';
import { SocialAuthController } from './social-auth.controller';
import { SocialModule } from './social.module';
import { ProfileController } from '../../profile/profile.controller';

const stub = (cls: any) => ({
  provide: cls,
  // Redis falso só responde o contador do limitador (1 = dentro do limite)
  useValue: cls === RedisService ? { evalLua: async () => 1 } : {},
});
const stubs = [
  PrismaService,
  RedisService,
  RmqService,
  FileSystemService,
  HashingService,
  TokenService,
  ResponseHandlerService,
  MailValidationService,
  WhatsAppValidationService,
];

@Global()
@Module({
  providers: [
    { provide: ConfigService, useValue: { get: () => undefined } },
    ...stubs.map(stub),
  ],
  exports: [ConfigService, ...stubs],
})
class GlobalStubs {}

describe('ligação de dependências do login social e da exclusão de conta', () => {
  it('SocialModule resolve todas as portas e o controller', async () => {
    const mod = await Test.createTestingModule({
      imports: [GlobalStubs, SocialModule],
    }).compile();
    expect(mod.get(SocialAuthController)).toBeDefined();
    expect(mod.get(SocialAccountRepository)).toBeDefined();
    expect(mod.get(AppleTokenRevoker).isConfigured()).toBe(false);
  });

  it('ProfileModule resolve a exclusão de conta com as portas do SocialModule', async () => {
    const mod = await Test.createTestingModule({
      imports: [GlobalStubs, ProfileModule],
    }).compile();
    expect(mod.get(ProfileController)).toBeDefined();
  });
});

describe('rotas HTTP do login social (validação real, provedores desligados)', () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const request = require('supertest');
  let app: any;
  beforeAll(async () => {
    const { ValidationPipe } = await import('@nestjs/common');
    const mod = await Test.createTestingModule({
      imports: [GlobalStubs, SocialModule],
    })
      .overrideProvider(ResponseHandlerService)
      .useValue(new ResponseHandlerService())
      .compile();
    app = mod.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        transform: true,
        whitelist: true,
        forbidNonWhitelisted: true,
      }),
    );
    await app.init();
  });
  afterAll(async () => app?.close());

  it('providers: tudo desligado sem configuração', async () => {
    const res = await request(app.getHttpServer()).get(
      '/client/auth/social/providers',
    );
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ google: [], apple: [] });
  });

  it('login: campo desconhecido e provedor inválido são recusados pelo DTO', async () => {
    const bad = await request(app.getHttpServer())
      .post('/client/auth/social/login')
      .send({ provider: 'facebook', challenge_id: 'x' });
    expect(bad.status).toBe(400);
    const extra = await request(app.getHttpServer())
      .post('/client/auth/social/login')
      .send({
        provider: 'apple',
        challenge_id: 'abcdefgh12',
        identity_token: 't',
        platform: 'ios',
      });
    expect(extra.status).toBe(400);
  });

  it('challenge com provedor desligado devolve 400 com mensagem humana', async () => {
    const res = await request(app.getHttpServer())
      .post('/client/auth/social/challenge')
      .send({ provider: 'apple', platform: 'ios' });
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/não está disponível/);
  });
});
