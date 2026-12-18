import { PUBLIC_TYPE_BUSINESS } from '@app/shared/enum';
import { removeSpecialCharacters } from '@app/shared/utils';
import { Transform, Type } from 'class-transformer';
import {
  IsArray,
  IsEnum,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';
import { OpeningHourDto } from './opening-hour.dto';

export class BusinessDto {
  @IsString()
  @IsNotEmpty()
  name: string;

  @IsString()
  @IsNotEmpty()
  category: string;

  @IsString()
  @IsOptional()
  business_category_custom: string;

  // Opcional: o cadastro novo não pergunta o tipo de atendimento.
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  placeType?: string;

  @IsString()
  @IsNotEmpty()
  @Transform(({ value }) => removeSpecialCharacters(value))
  zipCode: string;

  @IsString()
  @IsNotEmpty()
  street: string;

  @IsString()
  @IsNotEmpty()
  neighbourhood: string;

  @IsString()
  @IsNotEmpty()
  number: string;

  @IsString()
  @IsOptional()
  complement?: string;

  @IsString()
  @IsNotEmpty()
  city: string;

  @IsString()
  @IsNotEmpty()
  uf: string;

  // Opcionais: se o app não enviar o par, o servidor geocodifica o endereço
  // na criação da conta (apps antigos continuam enviando o pino escolhido).
  @IsOptional()
  @IsNumber()
  @Min(-90)
  @Max(90)
  latitude?: number;

  @IsOptional()
  @IsNumber()
  @Min(-180)
  @Max(180)
  longitude?: number;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => OpeningHourDto)
  openingHours: OpeningHourDto[];

  @IsEnum(PUBLIC_TYPE_BUSINESS)
  @IsNotEmpty()
  publicType: string;
}
