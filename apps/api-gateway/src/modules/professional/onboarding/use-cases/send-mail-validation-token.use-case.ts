import { SendMailTypeEnum, UserTypeEnum } from '@app/shared/enum';
import { Injectable } from '@nestjs/common';
import { MailValidationService } from 'apps/api-gateway/src/shared/services';
import { SendMailValidationTokenDto } from '../dto/requests/send-mail-validation-token.dto';

@Injectable()
export class SendMailValidationTokenUseCase {
  constructor(private readonly mailService: MailValidationService) {}

  async execute(dto: SendMailValidationTokenDto) {
    const { request_id } = await this.mailService.sendCode({
      request_id: dto.request_id,
      to: dto.email,
      type: SendMailTypeEnum.VALIDATION_CODE,
      user_type: UserTypeEnum.PROFESSIONAL,
    });
    // Cliente que enviou o ID (legado) continua recebendo `data: null`;
    // só quem pediu ao servidor para gerar recebe o ID.
    return dto.request_id ? null : { request_id };
  }
}
