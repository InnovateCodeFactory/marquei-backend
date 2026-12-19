import { CurrentUserDecorator } from '@app/shared/decorators/current-user.decorator';
import { ResponseHandlerService } from '@app/shared/services';
import { AppRequest, CurrentUser } from '@app/shared/types/app-request';
import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Patch,
  Post,
  Query,
  Req,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Response } from 'express';
import { EditPreferredContentDto } from './dto/requests/edit-preffered-content.dto';
import { EditProfileDto } from './dto/requests/edit-profile.dto';
import { GetGeneralLinkDto } from './dto/requests/get-general-link.dto';
import { ReportBugDto } from './dto/requests/report-bug.dto';
import { DeleteAccountDto } from './account-deletion/delete-account.dto';
import { DeleteCustomerAccountUseCase } from './account-deletion/delete-customer-account.use-case';
import { GetAccountSecurityUseCase } from './account-deletion/get-account-security.use-case';
import { IsPublic } from '@app/shared/decorators/isPublic.decorator';
import {
  EditPreferredContentUseCase,
  EditProfileUseCase,
  GetGeneralLinkByKeyUseCase,
  GetGeneralLinksUseCase,
  GetProfileDetailsUseCase,
  GetProfileMenuUseCase,
  ReportBugUseCase,
  UploadProfilePictureUseCase,
} from './use-cases';

@Controller('client/profile')
@ApiTags('Clients - Profile')
export class ProfileController {
  constructor(
    private readonly responseHandler: ResponseHandlerService,
    private readonly uploadProfilePictureUseCase: UploadProfilePictureUseCase,
    private readonly getProfileDetailsUseCase: GetProfileDetailsUseCase,
    private readonly getProfileMenuUseCase: GetProfileMenuUseCase,
    private readonly editProfileUseCase: EditProfileUseCase,
    private readonly reportBugUseCase: ReportBugUseCase,
    private readonly editPreferredContentUseCase: EditPreferredContentUseCase,
    private readonly getGeneralLinksUseCase: GetGeneralLinksUseCase,
    private readonly getGeneralLinkByKeyUseCase: GetGeneralLinkByKeyUseCase,
    private readonly deleteAccountUseCase: DeleteCustomerAccountUseCase,
    private readonly getAccountSecurityUseCase: GetAccountSecurityUseCase,
  ) {}

  @Post('profile-image')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: 10 * 1024 * 1024 }, // 10MB
      fileFilter: (_req, file, cb) => {
        const allowed = ['image/jpeg', 'image/png', 'image/webp'];
        if (!allowed.includes(file.mimetype))
          return cb(new BadRequestException('Tipo inválido'), false);
        cb(null, true);
      },
    }),
  )
  @ApiOperation({ summary: 'Upload profile image' })
  async uploadProfileImage(
    @UploadedFile() file: Express.Multer.File,
    @CurrentUserDecorator() user: CurrentUser,
    @Res() res: Response,
  ) {
    return await this.responseHandler.handle({
      method: () => this.uploadProfilePictureUseCase.execute(file, user),
      res,
      successStatus: 201,
    });
  }

  @Get('me')
  @ApiOperation({ summary: 'Get profile details' })
  async getProfileDetails(@Req() req: AppRequest, @Res() res: Response) {
    return await this.responseHandler.handle({
      method: () => this.getProfileDetailsUseCase.execute(req),
      res,
    });
  }

  @Get('menu')
  @ApiOperation({ summary: 'Get profile menu items hidden by system config' })
  async getProfileMenu(@Res() res: Response) {
    return await this.responseHandler.handle({
      method: () => this.getProfileMenuUseCase.execute(),
      res,
    });
  }

  @Patch('me')
  @ApiOperation({ summary: 'Edit profile' })
  async editProfile(
    @Req() req: AppRequest,
    @Body() dto: EditProfileDto,
    @Res() res: Response,
  ) {
    return await this.responseHandler.handle({
      method: () => this.editProfileUseCase.execute(dto, req),
      res,
    });
  }

  @Post('report-bug')
  @ApiOperation({ summary: 'Report a bug' })
  async reportBug(
    @Req() req: AppRequest,
    @Body() dto: ReportBugDto,
    @Res() res: Response,
  ) {
    return await this.responseHandler.handle({
      method: () => this.reportBugUseCase.execute(dto, req),
      res,
      successStatus: 201,
    });
  }

  @Patch('preferred-content')
  @ApiOperation({ summary: 'Edit preferred content' })
  async editPreferredContent(
    @Req() req: AppRequest,
    @Body() dto: EditPreferredContentDto,
    @Res() res: Response,
  ) {
    return await this.responseHandler.handle({
      method: () => this.editPreferredContentUseCase.execute(dto, req),
      res,
    });
  }

  @Get('general-links')
  @IsPublic()
  @ApiOperation({ summary: 'Get system general links' })
  async getGeneralLinks(@Res() res: Response) {
    return await this.responseHandler.handle({
      method: () => this.getGeneralLinksUseCase.execute(),
      res,
    });
  }

  @Get('general-link')
  @IsPublic()
  @ApiOperation({ summary: 'Get a specific system link by key' })
  async getGeneralLink(
    @Res() res: Response,
    @Query() query: GetGeneralLinkDto,
  ) {
    return await this.responseHandler.handle({
      method: () => this.getGeneralLinkByKeyUseCase.execute(query),
      res,
    });
  }

  @Get('account/security')
  @ApiOperation({ summary: 'Formas de confirmar a identidade para excluir a conta' })
  async getAccountSecurity(
    @Res() res: Response,
    @CurrentUserDecorator() user: CurrentUser,
  ) {
    return await this.responseHandler.handle({
      method: () => this.getAccountSecurityUseCase.execute(user),
      res,
    });
  }

  @Delete('account')
  @ApiOperation({
    summary: 'Excluir a conta (anonimiza os dados pessoais)',
  })
  async deleteAccount(
    @Res() res: Response,
    @Body() body: DeleteAccountDto,
    @CurrentUserDecorator() user: CurrentUser,
  ) {
    const social = body.social;
    return await this.responseHandler.handle({
      method: () =>
        this.deleteAccountUseCase.execute(
          {
            password: body.password,
            social: social
              ? {
                  provider: social.provider,
                  challengeId: social.challenge_id,
                  state: social.state,
                  code: social.code,
                  codeVerifier: social.code_verifier,
                  identityToken: social.identity_token,
                  authorizationCode: social.authorization_code,
                }
              : undefined,
          },
          user,
        ),
      res,
    });
  }
}
