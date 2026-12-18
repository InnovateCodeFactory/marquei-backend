import { systemGeneralSettings } from '@app/shared/config/system-general-settings';
import { Injectable } from '@nestjs/common';

/**
 * Itens do menu de Perfil do client-app que o app deve esconder. A lista vem de
 * `client_profile_hidden_items` em GENERAL_CONFIG: ligar ou desligar um item é mudar a
 * config e reiniciar o api-gateway, sem build novo do app. Item que não está na lista
 * aparece; o app ignora chave que não conhece. Sem a chave na config, Planos fica escondido
 * (`DEFAULT_CLIENT_PROFILE_HIDDEN_ITEMS`).
 */
@Injectable()
export class GetProfileMenuUseCase {
  async execute() {
    return {
      hidden_items: [...systemGeneralSettings.client_profile_hidden_items],
    };
  }
}
