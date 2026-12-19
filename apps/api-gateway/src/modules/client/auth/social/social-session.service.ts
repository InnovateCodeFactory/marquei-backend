import { FileSystemService, TokenService } from '@app/shared/services';
import { Injectable } from '@nestjs/common';
import { SocialAccount } from './social.types';

@Injectable()
export class SocialSessionService {
  constructor(
    private readonly tokenService: TokenService,
    private readonly fileSystem: FileSystemService,
  ) {}

  /** Mesma forma do `POST /client/auth/login`, mais os campos do login social. */
  async issue(account: SocialAccount) {
    const { accessToken, refreshToken } =
      await this.tokenService.issueTokenPair({
        id: account.userId,
        user_type: 'CUSTOMER',
      });
    const profile_image = account.profileImageKey
      ? this.fileSystem.getPublicUrl({ key: account.profileImageKey })
      : null;
    return {
      status: 'authenticated' as const,
      token: accessToken,
      refresh_token: refreshToken,
      user: {
        name: account.name,
        phone: account.phone,
        personId: account.personId,
        id: account.userId,
        has_push_token: account.hasPushToken,
        profile_image,
        preferred_content_genre: account.preferredContentGenre,
      },
      should_open_content_modal: !account.preferredContentGenre,
      profile_incomplete: !account.phone,
      is_new_account: !!account.created,
    };
  }
}
