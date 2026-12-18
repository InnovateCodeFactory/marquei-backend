import { BusinessPublicTypeEnum } from '@app/shared/enum';
import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsEnum,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export const HOME_FEED_SORTS = ['recommended', 'nearby', 'rating'] as const;
export type HomeFeedSort = (typeof HOME_FEED_SORTS)[number];

export class GetHomeFeedDto {
  @IsInt()
  @Min(1)
  @Max(500)
  @IsOptional()
  @ApiPropertyOptional({
    description: 'Página de 1 a 500 (padrão: 1)',
    example: 1,
  })
  page?: number;

  @IsInt()
  @Min(1)
  @Max(30)
  @IsOptional()
  @ApiPropertyOptional({
    description: 'Itens por página, de 1 a 30 (padrão: 10)',
    example: 10,
  })
  limit?: number;

  @IsIn(HOME_FEED_SORTS)
  @IsOptional()
  @ApiPropertyOptional({
    description:
      'Ordenação. `nearby` exige latitude e longitude; sem elas a resposta cai para `recommended` e devolve a ordenação efetiva em `sort`.',
    enum: HOME_FEED_SORTS,
    example: 'recommended',
  })
  sort?: HomeFeedSort;

  @IsString()
  @MaxLength(64)
  @IsOptional()
  @ApiPropertyOptional({ description: 'Filtra por categoria do negócio' })
  category_id?: string;

  @IsNumber()
  @Min(-90)
  @Max(90)
  @IsOptional()
  @ApiPropertyOptional({ description: 'Latitude do usuário', example: -15.79 })
  latitude?: number;

  @IsNumber()
  @Min(-180)
  @Max(180)
  @IsOptional()
  @ApiPropertyOptional({ description: 'Longitude do usuário', example: -47.88 })
  longitude?: number;

  @IsEnum(BusinessPublicTypeEnum)
  @IsOptional()
  @ApiPropertyOptional({
    description: 'Conteúdo preferido do usuário',
    enum: BusinessPublicTypeEnum,
  })
  preferred_content?: BusinessPublicTypeEnum;
}
