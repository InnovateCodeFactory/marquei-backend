import { EnvSchemaType } from '@app/shared/environment';
import {
  isAllowedWebOrigin,
  parseAllowedWebOrigins,
} from '@app/shared/utils/web-origins';
import { Logger, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import * as express from 'express';
import { AppModule } from './app.module';
import { swagger } from './swagger';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  const configService = app.get(ConfigService<EnvSchemaType>);
  app.set('trust proxy', 'loopback');
  app.setGlobalPrefix('api');
  const allowedWebOrigins = parseAllowedWebOrigins(
    configService.get<string>('WEB_APP_ORIGINS'),
  );

  app.enableCors({
    origin: (origin, callback) => {
      if (!origin) return callback(null, true);
      if (allowedWebOrigins.origins.size === 0) return callback(null, true);
      if (isAllowedWebOrigin(origin, allowedWebOrigins)) {
        return callback(null, true);
      }
      return callback(new Error('Origin not allowed by CORS'), false);
    },
    credentials: true,
  });
  app.useGlobalPipes(
    new ValidationPipe({
      transform: true,
      whitelist: true,
      forbidNonWhitelisted: true,
    }),
  );

  app.use(
    '/api/webhooks/stripe',
    // Rota desativada (410). Mantido para a reativação, que precisa do corpo cru para a assinatura.
    express.raw({ type: 'application/json' }),
  );

  const isProd = configService.get('NODE_ENV') === 'production';
  const logger = new Logger('Main');

  !isProd && swagger(app);

  try {
    const PORT = configService.getOrThrow('PORT');

    await app.listen(PORT, '0.0.0.0');
    logger.debug(`🚀 API Gateway is running on: http://localhost:${PORT}/api`);
  } catch (error) {
    logger.error(`Error starting API Gateway: ${error.message}`, error.stack);
  }
}
bootstrap();
