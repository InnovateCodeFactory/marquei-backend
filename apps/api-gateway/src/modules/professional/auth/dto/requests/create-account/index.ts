import { removeSpecialCharacters } from '@app/shared/utils';
import { Transform, Type } from 'class-transformer';
import {
  IsEmail,
  IsNotEmpty,
  IsOptional,
  IsString,
  ValidateNested,
} from 'class-validator';
import { BusinessDto } from './business.dto';

export class CreateAccountDto {
  @IsString()
  @IsNotEmpty()
  name: string;

  @IsEmail()
  @IsNotEmpty()
  email: string;

  @IsString()
  @IsNotEmpty()
  password: string;

  @IsString()
  @IsNotEmpty()
  @Transform(({ value }) => removeSpecialCharacters(value))
  phone: string;

  // Opcional desde o onboarding enxuto: o profissional preenche depois no Perfil.
  // Apps antigos continuam enviando o CPF.
  @IsOptional()
  @IsString()
  @Transform(({ value }) =>
    typeof value === 'string' ? removeSpecialCharacters(value) : value,
  )
  documentNumber?: string;

  // Opcional: o app novo envia o id da validação do WhatsApp feita nesta tentativa;
  // o servidor então exige que a prova seja DESSE id (e do mesmo telefone).
  // Sem ele (app antigo) cai na busca por telefone + janela de 15 min.
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  phone_validation_request_id?: string;

  @ValidateNested()
  @Type(() => BusinessDto)
  business: BusinessDto;
}
