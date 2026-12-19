import { applyDecorators, SetMetadata } from '@nestjs/common';

export const IS_PUBLIC_KEY = 'IS_PUBLIC';
export const IS_PUBLIC_REASON_KEY = 'IS_PUBLIC_REASON';

/**
 * Marca a rota como pública (o `AuthGuard` global não exige token). O motivo é
 * opcional e documenta por que a rota abre mão de autenticação; as rotas do
 * login social são obrigadas a trazê-lo (ver spec de cobertura).
 */
export const IsPublic = (reason?: string) => {
  return applyDecorators(
    SetMetadata(IS_PUBLIC_KEY, true),
    ...(reason ? [SetMetadata(IS_PUBLIC_REASON_KEY, reason)] : []),
  );
};
