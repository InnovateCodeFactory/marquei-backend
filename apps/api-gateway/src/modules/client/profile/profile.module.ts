import { Module } from '@nestjs/common';
import { SocialModule } from '../auth/social/social.module';
import { AccountDeletionRepository } from './account-deletion/account-deletion.port';
import { DeleteCustomerAccountUseCase } from './account-deletion/delete-customer-account.use-case';
import { GetAccountSecurityUseCase } from './account-deletion/get-account-security.use-case';
import { PrismaAccountDeletionRepository } from './account-deletion/prisma-account-deletion.repository';
import { ProfileController } from './profile.controller';
import {
  EditPreferredContentUseCase,
  EditProfileUseCase,
  GetGeneralLinksUseCase,
  GetGeneralLinkByKeyUseCase,
  GetProfileDetailsUseCase,
  GetProfileMenuUseCase,
  ReportBugUseCase,
  UploadProfilePictureUseCase,
} from './use-cases';

@Module({
  imports: [SocialModule],
  controllers: [ProfileController],
  providers: [
    UploadProfilePictureUseCase,
    GetProfileDetailsUseCase,
    GetProfileMenuUseCase,
    EditProfileUseCase,
    ReportBugUseCase,
    EditPreferredContentUseCase,
    GetGeneralLinksUseCase,
    GetGeneralLinkByKeyUseCase,
    DeleteCustomerAccountUseCase,
    GetAccountSecurityUseCase,
    { provide: AccountDeletionRepository, useClass: PrismaAccountDeletionRepository },
  ],
})
export class ProfileModule {}
