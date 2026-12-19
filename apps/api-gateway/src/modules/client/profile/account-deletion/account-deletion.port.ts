import { SocialProviderName } from '../../auth/social/social.types';

export interface DeletionSubject {
  userId: string;
  personId: string | null;
  passwordHash: string;
  identities: Array<{ provider: SocialProviderName; subject: string }>;
}

/** Apareceu agendamento futuro ativo entre a checagem e a anonimização. */
export class OpenAppointmentsError extends Error {
  constructor() {
    super('open appointments');
    this.name = 'OpenAppointmentsError';
  }
}

/** Tudo que a exclusão de conta lê e grava. Adaptador Prisma e fake em memória. */
export abstract class AccountDeletionRepository {
  abstract load(userId: string): Promise<DeletionSubject | null>;

  /** Agendamentos futuros ainda ativos: a conta não some com compromisso aberto. */
  abstract countOpenFutureAppointments(
    personId: string,
    now: Date,
  ): Promise<number>;

  /**
   * Anonimiza em uma transação. As linhas continuam (agendamento, ficha do
   * negócio e avaliação apontam para elas por id), sem nenhum dado pessoal.
   * Refaz a contagem de agendamento futuro dentro da transação (com a Person travada) e
   * lança OpenAppointmentsError se surgiu algum.
   * Devolve as chaves de arquivo que saíram do banco, para apagar do storage.
   */
  abstract anonymize(input: {
    userId: string;
    personId: string | null;
    passwordHash: string;
    /** Instante da checagem de agendamento futuro, refeita dentro da transação. */
    now: Date;
  }): Promise<{ storageKeys: string[] }>;
}
