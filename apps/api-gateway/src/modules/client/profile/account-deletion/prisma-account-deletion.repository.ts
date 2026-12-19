import { PrismaService } from '@app/shared';
import { Injectable } from '@nestjs/common';
import {
  AccountDeletionRepository,
  DeletionSubject,
  OpenAppointmentsError,
} from './account-deletion.port';

export const REMOVED_USER_NAME = 'Conta removida';
export const REMOVED_PERSON_NAME = 'Cliente removido';
export const removedEmail = (userId: string) =>
  `deleted+${userId}@deleted.invalid`;

@Injectable()
export class PrismaAccountDeletionRepository extends AccountDeletionRepository {
  constructor(private readonly prisma: PrismaService) {
    super();
  }

  async load(userId: string): Promise<DeletionSubject | null> {
    const user = await this.prisma.user.findFirst({
      where: { id: userId, user_type: 'CUSTOMER' },
      select: {
        id: true,
        personId: true,
        password: true,
        identities: { select: { provider: true, provider_subject: true } },
      },
    });
    if (!user) return null;
    return {
      userId: user.id,
      personId: user.personId,
      passwordHash: user.password,
      identities: user.identities.map((i) => ({
        provider: i.provider === 'GOOGLE' ? 'google' : 'apple',
        subject: i.provider_subject,
      })),
    };
  }

  countOpenFutureAppointments(personId: string, now: Date) {
    return this.prisma.appointment.count({
      where: {
        personId,
        status: { in: ['PENDING', 'CONFIRMED'] },
        start_at_utc: { gt: now },
      },
    });
  }

  async anonymize(input: {
    userId: string;
    personId: string | null;
    passwordHash: string;
    now: Date;
  }) {
    const { userId, personId } = input;
    return this.prisma.$transaction(
      async (tx) => {
        // Trava a linha da Person: agendamento em criação (que segura a chave
        // estrangeira da Person) termina antes da contagem abaixo, e quem chegar
        // depois espera esta transação. A contagem é refeita aqui, já com a trava.
        if (personId) {
          await tx.$queryRaw`SELECT id FROM "Person" WHERE id = ${personId} FOR UPDATE`;
          const open = await tx.appointment.count({
            where: {
              personId,
              status: { in: ['PENDING', 'CONFIRMED'] },
              start_at_utc: { gt: input.now },
            },
          });
          if (open > 0) throw new OpenAppointmentsError();
        }
        const media = await tx.uploadedMedia.findMany({
          where: { userId },
          select: { key: true },
        });
        const personImage = personId
          ? (
              await tx.person.findUnique({
                where: { id: personId },
                select: { profile_image: true },
              })
            )?.profile_image
          : null;

        await tx.user.update({
          where: { id: userId },
          data: {
            name: REMOVED_USER_NAME,
            email: removedEmail(userId),
            password: input.passwordHash,
            temporary_password: null,
            document_number: null,
            push_token: null,
          },
        });

        if (personId) {
          await tx.person.update({
            where: { id: personId },
            data: {
              name: REMOVED_PERSON_NAME,
              email: null,
              phone: null,
              document_number: null,
              birthdate: null,
              profile_image: null,
              preferred_content_genre: null,
            },
          });
          // cópias de contato que o negócio guardou da pessoa
          await tx.businessCustomer.updateMany({
            where: { personId },
            data: { email: null, phone: null, notes: null },
          });
          await tx.waitlistEntry.updateMany({
            where: { personId, status: 'WAITING' },
            data: { status: 'CANCELED' },
          });
          await tx.reminderJob.updateMany({
            where: { personId, status: { in: ['PENDING', 'SCHEDULED'] } },
            data: { status: 'CANCELED' },
          });
          await tx.favorite.deleteMany({ where: { personId } });
          await tx.inAppNotification.deleteMany({ where: { personId } });
        }

        await tx.businessRatingPrompt.deleteMany({ where: { userId } });
        await tx.bugReports.deleteMany({ where: { userId } });
        await tx.appUpdateInteraction.deleteMany({
          where: { user_id: userId },
        });
        await tx.appReviewEvent.updateMany({
          where: { user_id: userId },
          data: { user_id: null },
        });
        await tx.guest.updateMany({
          where: { userId },
          data: { userId: null, push_token: null, device_info: {} },
        });
        await tx.userIdentity.deleteMany({ where: { userId } });
        await tx.socialLinkChallenge.deleteMany({ where: { userId } });
        await tx.uploadedMedia.deleteMany({ where: { userId } });
        // log de requisição guarda corpo e resposta (PII) por user_id, sem FK
        await tx.logs.deleteMany({ where: { user_id: userId } });

        const storageKeys = [
          ...media.map((m) => m.key),
          ...(personImage ? [personImage] : []),
        ];
        return { storageKeys: Array.from(new Set(storageKeys)) };
      },
      {
        timeout: 30_000,
        maxWait: 10_000,
      },
    );
  }
}
