import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEmail, IsNotEmpty, IsOptional, IsString } from 'class-validator';

export class SendMailValidationTokenDto {
  @IsEmail()
  @IsNotEmpty()
  @ApiProperty({ description: 'Email do usuário' })
  email: string;

  // Opcional: se ausente, o servidor gera o ID e o devolve na resposta.
  // Apps antigos continuam enviando o ID gerado na validação de telefone.
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @ApiPropertyOptional({
    description:
      'Request ID (legado: gerado na validação de telefone). Se omitido, o servidor gera e devolve.',
  })
  request_id?: string;
}
