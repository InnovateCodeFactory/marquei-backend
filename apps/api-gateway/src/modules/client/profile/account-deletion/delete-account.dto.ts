import { Type } from 'class-transformer';
import {
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  Length,
  MaxLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { SOCIAL_PROVIDERS } from '../../auth/social/social.types';
import type { SocialProviderName } from '../../auth/social/social.types';

export class DeleteAccountSocialDto {
  @IsIn(SOCIAL_PROVIDERS as unknown as string[])
  provider: SocialProviderName;

  @IsString()
  @Length(8, 128)
  challenge_id: string;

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

  @ValidateIf((o) => o.provider === 'apple')
  @IsString()
  @IsNotEmpty()
  @MaxLength(8192)
  identity_token?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2048)
  authorization_code?: string;
}

export class DeleteAccountDto {
  @IsOptional()
  @IsString()
  @MaxLength(200)
  password?: string;

  @IsOptional()
  @ValidateNested()
  @Type(() => DeleteAccountSocialDto)
  social?: DeleteAccountSocialDto;
}
