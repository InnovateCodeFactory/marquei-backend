import { Module } from '@nestjs/common';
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
  ],
})
export class ProfileModule {}
