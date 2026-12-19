import { Module } from '@nestjs/common';
import { SocialModule } from './social/social.module';
import { AuthController } from './auth.controller';
import {
  CreateCustomerUseCase,
  CustomerFirstAccessUseCase,
  LoginUseCase,
  RequestPasswordResetUseCase,
  ResetPasswordUseCase,
  ValidatePasswordResetCodeUseCase,
} from './use-cases';
import { LogoutUseCase } from './use-cases/logout.use-case';
import { RefreshTokenUseCase } from './use-cases/refresh-token.use-case';
import { RegisterVisitUseCase } from './use-cases/register-visit.use-case';
import { RegisterPushTokenUseCase } from './use-cases/register-push-token.use-case';
import { RegisterGuestPushTokenUseCase } from './use-cases/register-guest-push-token.use-case';

@Module({
  imports: [SocialModule],
  controllers: [AuthController],
  providers: [
    CustomerFirstAccessUseCase,
    CreateCustomerUseCase,
    LoginUseCase,
    RefreshTokenUseCase,
    LogoutUseCase,
    RegisterVisitUseCase,
    RegisterPushTokenUseCase,
    RegisterGuestPushTokenUseCase,
    RequestPasswordResetUseCase,
    ValidatePasswordResetCodeUseCase,
    ResetPasswordUseCase,
  ],
})
export class AuthModule {}
