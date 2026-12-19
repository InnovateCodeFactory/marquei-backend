import { ApiProperty } from '@nestjs/swagger';
import {
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  Length,
  Matches,
  MaxLength,
  ValidateIf,
} from 'class-validator';
import { SOCIAL_PLATFORMS, SOCIAL_PROVIDERS } from '../social.types';
import type { SocialPlatform, SocialProviderName } from '../social.types';

export class CreateSocialChallengeDto {
  @IsIn(SOCIAL_PROVIDERS as unknown as string[])
  @ApiProperty({ enum: SOCIAL_PROVIDERS })
  provider: SocialProviderName;

  @IsIn(SOCIAL_PLATFORMS as unknown as string[])
  @ApiProperty({ enum: SOCIAL_PLATFORMS })
  platform: SocialPlatform;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  @ApiProperty({ required: false, description: 'Só Google: redirect do app' })
  redirect_uri?: string;
}

export class SocialLoginDto {
  @IsIn(SOCIAL_PROVIDERS as unknown as string[])
  provider: SocialProviderName;

  @IsString()
  @Length(8, 128)
  challenge_id: string;

  // Google
  @ValidateIf((o) => o.provider === 'google')
  @IsString()
  @Length(8, 128)
  state?: string;

  @ValidateIf((o) => o.provider === 'google')
  @IsString()
  @IsNotEmpty()
  @MaxLength(2048)
  code?: string;

  @ValidateIf((o) => o.provider === 'google')
  @IsString()
  @Length(43, 128)
  code_verifier?: string;

  // Apple
  @ValidateIf((o) => o.provider === 'apple')
  @IsString()
  @IsNotEmpty()
  @MaxLength(8192)
  identity_token?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  device_token?: string;
}

export class ConfirmSocialLinkDto {
  @IsString()
  @Length(8, 128)
  link_challenge_id: string;

  @IsString()
  @Matches(/^\d{4,8}$/, { message: 'Código inválido' })
  code: string;
}

export class RequestSocialPhoneDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(32)
  phone: string;
}

export class CompleteSocialPhoneDto {
  @IsString()
  @Length(8, 128)
  request_id: string;

  @IsString()
  @Matches(/^\d{4,8}$/, { message: 'Código inválido' })
  code: string;
}
