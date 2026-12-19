import { Injectable } from '@nestjs/common';
import { SocialConfigService } from '../social-config.service';

/** Diz ao app quais botões mostrar. Sem segredo: só plataformas ligadas. */
@Injectable()
export class GetSocialProvidersUseCase {
  constructor(private readonly config: SocialConfigService) {}

  execute() {
    return {
      google: this.config.platformsFor('google'),
      apple: this.config.platformsFor('apple'),
    };
  }
}
