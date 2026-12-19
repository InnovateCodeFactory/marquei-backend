import { CurrentUserDecorator } from '@app/shared/decorators/current-user.decorator';
import { IsPublic } from '@app/shared/decorators/isPublic.decorator';
import { ResponseHandlerService } from '@app/shared/services';
import { AppRequest, CurrentUser } from '@app/shared/types/app-request';
import { getClientIp } from '@app/shared/utils';
import { Body, Controller, Get, Post, Req, Res } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Response } from 'express';
import {
  CompleteSocialPhoneDto,
  ConfirmSocialLinkDto,
  CreateSocialChallengeDto,
  RequestSocialPhoneDto,
  SocialLoginDto,
} from './dto/social.dto';
import { ConfirmSocialLinkUseCase } from './use-cases/confirm-social-link.use-case';
import { CreateSocialChallengeUseCase } from './use-cases/create-social-challenge.use-case';
import { GetSocialProvidersUseCase } from './use-cases/get-social-providers.use-case';
import {
  CompleteSocialPhoneUseCase,
  RequestSocialPhoneUseCase,
} from './use-cases/social-phone.use-cases';
import { SocialLoginUseCase } from './use-cases/social-login.use-case';

@Controller('client/auth/social')
@ApiTags('Clients - Social login')
export class SocialAuthController {
  constructor(
    private readonly responseHandler: ResponseHandlerService,
    private readonly getProviders: GetSocialProvidersUseCase,
    private readonly createChallenge: CreateSocialChallengeUseCase,
    private readonly login: SocialLoginUseCase,
    private readonly confirmLink: ConfirmSocialLinkUseCase,
    private readonly requestPhone: RequestSocialPhoneUseCase,
    private readonly completePhone: CompleteSocialPhoneUseCase,
  ) {}

  @Get('providers')
  @IsPublic('o app consulta quais botões mostrar antes de qualquer login')
  @ApiOperation({ summary: 'Provedores sociais ligados por plataforma' })
  async providers(@Res() res: Response) {
    return this.responseHandler.handle({
      method: async () => this.getProviders.execute(),
      res,
    });
  }

  @Post('challenge')
  @IsPublic('antecede o login: emite nonce e state de uso único')
  @ApiOperation({ summary: 'Emite o desafio do login social' })
  async challenge(
    @Res() res: Response,
    @Req() req: AppRequest,
    @Body() body: CreateSocialChallengeDto,
  ) {
    return this.responseHandler.handle({
      method: () =>
        this.createChallenge.execute(body, { ip: getClientIp(req) }),
      res,
    });
  }

  @Post('login')
  @IsPublic('é o próprio login: prova de posse vem do provedor')
  @ApiOperation({ summary: 'Login social (Google ou Apple)' })
  async socialLogin(
    @Res() res: Response,
    @Req() req: AppRequest,
    @Body() body: SocialLoginDto,
  ) {
    return this.responseHandler.handle({
      method: () =>
        this.login.execute(
          {
            ...body,
            challengeId: body.challenge_id,
            codeVerifier: body.code_verifier,
            identityToken: body.identity_token,
          },
          { ip: getClientIp(req) },
        ),
      res,
    });
  }

  @Post('link/confirm')
  @IsPublic(
    'vincula a conta social antes de existir sessão; exige código enviado ao e-mail',
  )
  @ApiOperation({ summary: 'Confirma o vínculo por código de e-mail' })
  async link(
    @Res() res: Response,
    @Req() req: AppRequest,
    @Body() body: ConfirmSocialLinkDto,
  ) {
    return this.responseHandler.handle({
      method: () =>
        this.confirmLink.execute(body, {
          ip: getClientIp(req),
          userAgent: req.headers['user-agent'],
        }),
      res,
    });
  }

  @Post('phone/request')
  @ApiOperation({
    summary: 'Pede código por WhatsApp para o telefone da conta social',
  })
  async phoneRequest(
    @Res() res: Response,
    @Body() body: RequestSocialPhoneDto,
    @CurrentUserDecorator() user: CurrentUser,
  ) {
    return this.responseHandler.handle({
      method: () => this.requestPhone.execute(body, user),
      res,
    });
  }

  @Post('complete-phone')
  @ApiOperation({ summary: 'Confirma o telefone da conta social' })
  async phoneComplete(
    @Res() res: Response,
    @Req() req: AppRequest,
    @Body() body: CompleteSocialPhoneDto,
    @CurrentUserDecorator() user: CurrentUser,
  ) {
    return this.responseHandler.handle({
      method: () =>
        this.completePhone.execute(body, user, {
          ip: getClientIp(req),
          userAgent: req.headers['user-agent'],
        }),
      res,
    });
  }
}
