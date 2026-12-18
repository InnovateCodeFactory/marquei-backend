import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsEmail,
  IsEnum,
  IsNumber,
  IsOptional,
  IsString,
} from 'class-validator';
import { PUBLIC_TYPE_BUSINESS } from '@app/shared/enum';

export class EditBusinessDto {
  @IsOptional()
  @IsString()
  @ApiPropertyOptional({ description: 'Business name' })
  name?: string;

  @IsOptional()
  @IsString()
  @ApiPropertyOptional({ description: 'Business description' })
  description?: string | null;

  @IsOptional()
  @IsString()
  @ApiPropertyOptional({ description: 'Business phone' })
  phone?: string | null;

  @IsOptional()
  @IsEmail()
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @ApiPropertyOptional({ description: 'Business email' })
  email?: string | null;

  @IsOptional()
  @IsString()
  @ApiPropertyOptional({ description: 'Website URL' })
  website?: string | null;

  @IsOptional()
  @IsString()
  @ApiPropertyOptional({ description: 'Instagram URL' })
  instagram?: string | null;

  @IsOptional()
  @IsString()
  @ApiPropertyOptional({ description: 'Zip code' })
  zipCode?: string | null;

  @IsOptional()
  @IsString()
  @ApiPropertyOptional({ description: 'Street' })
  street?: string | null;

  @IsOptional()
  @IsString()
  @ApiPropertyOptional({ description: 'Neighbourhood' })
  neighbourhood?: string | null;

  @IsOptional()
  @IsString()
  @ApiPropertyOptional({ description: 'Number' })
  number?: string | null;

  @IsOptional()
  @IsString()
  @ApiPropertyOptional({ description: 'Complement' })
  complement?: string | null;

  @IsOptional()
  @IsString()
  @ApiPropertyOptional({ description: 'City' })
  city?: string | null;

  @IsOptional()
  @IsString()
  @ApiPropertyOptional({ description: 'UF' })
  uf?: string | null;

  @IsOptional()
  @IsEnum(PUBLIC_TYPE_BUSINESS)
  @ApiPropertyOptional({
    description: 'Público atendido (FEMALE, MALE ou BOTH)',
    enum: PUBLIC_TYPE_BUSINESS,
  })
  public_type?: PUBLIC_TYPE_BUSINESS;

  @IsOptional()
  @ApiPropertyOptional({ description: 'Opening hours JSON object' })
  opening_hours?: any;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @ApiPropertyOptional({ description: 'Business latitude' })
  latitude?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @ApiPropertyOptional({ description: 'Business longitude' })
  longitude?: number;
}
