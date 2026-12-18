import { HashingService, ResponseHandlerService } from '@app/shared/services';
import { HttpModule } from '@nestjs/axios';
import { Module } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { GeocodeAddressUseCase } from '../business/use-cases/geocode-address.use-case';
import { CheckActiveSubscriptionUseCase } from '../plans/use-cases/check-active-subscription.use-case';
import { AuthController } from './auth.controller';
import {
  ConsumeWebSsoLinkUseCase,
  CreateAccountUseCase,
  CreateWebSsoLinkUseCase,
  FirstAccessUseCase,
  LoginUseCase,
  LogoutUseCase,
  RefreshTokenUseCase,
  RegisterPushTokenUseCase,
  RequestPasswordResetUseCase,
  ResetPasswordUseCase,
  UpdatePasswordConfirmCodeUseCase,
  UpdatePasswordUseCase,
  ValidatePasswordResetCodeUseCase,
} from './use-cases';

@Module({
  imports: [HttpModule],
  controllers: [AuthController],
  providers: [
    ResponseHandlerService,
    HashingService,
    JwtService,
    LoginUseCase,
    FirstAccessUseCase,
    CreateAccountUseCase,
    CreateWebSsoLinkUseCase,
    ConsumeWebSsoLinkUseCase,
    RegisterPushTokenUseCase,
    RefreshTokenUseCase,
    LogoutUseCase,
    RequestPasswordResetUseCase,
    ValidatePasswordResetCodeUseCase,
    ResetPasswordUseCase,
    UpdatePasswordUseCase,
    UpdatePasswordConfirmCodeUseCase,

    // UseCases externos
    CheckActiveSubscriptionUseCase,
    GeocodeAddressUseCase,
  ],
})
export class AuthModule {}
