import { PrismaService } from '@app/shared';
import { Injectable } from '@nestjs/common';
import {
  CustomerPhoneRepository,
  PhoneInUseError,
  PhoneMergeBlockedError,
} from '../ports';

@Injectable()
export class PrismaCustomerPhoneRepository extends CustomerPhoneRepository {
  constructor(private readonly prisma: PrismaService) {
    super();
  }

  async findPhoneOwner(phone: string) {
    const person = await this.prisma.person.findUnique({
      where: { phone },
      select: { id: true, user: { select: { id: true } } },
    });
    return person ? { personId: person.id, hasUser: !!person.user } : null;
  }

  async attachPhone(input: { userId: string; phone: string }) {
    try {
      return await this.attachPhoneTx(input);
    } catch (e: any) {
      // duas contas disputando o mesmo telefone: a perdedora cai na unicidade
      if (e?.code === 'P2002') throw new PhoneInUseError();
      throw e;
    }
  }

  private async attachPhoneTx({
    userId,
    phone,
  }: {
    userId: string;
    phone: string;
  }) {
    return this.prisma.$transaction(async (tx) => {
      const user = await tx.user.findFirst({
        where: { id: userId, user_type: 'CUSTOMER' },
        select: { personId: true },
      });
      if (!user?.personId) throw new PhoneMergeBlockedError();
      const ownId = user.personId;

      const owner = await tx.person.findUnique({
        where: { phone },
        select: {
          id: true,
          email: true,
          profile_image: true,
          preferred_content_genre: true,
          user: { select: { id: true } },
        },
      });

      if (!owner) {
        try {
          await tx.person.update({ where: { id: ownId }, data: { phone } });
        } catch (e: any) {
          // outra conta pegou o telefone no mesmo instante
          if (e?.code === 'P2002') throw new PhoneInUseError();
          throw e;
        }
        return { personId: ownId };
      }
      if (owner.id === ownId) return { personId: ownId };
      if (owner.user) throw new PhoneInUseError();
      // Trava a Person do salão e relê o dono: duas contas disputando o mesmo
      // telefone se enfileiram aqui, e a segunda vê que a Person já tem conta.
      await tx.$queryRaw`SELECT id FROM "Person" WHERE id = ${owner.id} FOR UPDATE`;
      const holder = await tx.user.findFirst({
        where: { personId: owner.id },
        select: { id: true },
      });
      if (holder) throw new PhoneInUseError();

      // O telefone é de uma Person que um profissional já cadastrou. A conta
      // passa a apontar para ela (histórico de agendamentos fica com o cliente).
      const own = await tx.person.findUnique({
        where: { id: ownId },
        select: {
          email: true,
          profile_image: true,
          preferred_content_genre: true,
          _count: {
            select: {
              Appointment: true,
              businessLinks: true,
              ReminderJob: true,
              waitlistEntries: true,
              customerPlanSubscriptions: true,
              recurringAppointmentSeries: true,
            },
          },
        },
      });
      if (!own || Object.values(own._count).some((n) => n > 0)) {
        throw new PhoneMergeBlockedError();
      }

      const favorites = await tx.favorite.findMany({
        where: { personId: ownId },
        select: { businessId: true },
      });
      if (favorites.length) {
        await tx.favorite.createMany({
          data: favorites.map((f) => ({
            personId: owner.id,
            businessId: f.businessId,
          })),
          skipDuplicates: true,
        });
        await tx.favorite.deleteMany({ where: { personId: ownId } });
      }
      await tx.inAppNotification.updateMany({
        where: { personId: ownId },
        data: { personId: owner.id },
      });

      // e-mail é único: libera na Person descartada antes de dar à dona do telefone
      await tx.person.update({ where: { id: ownId }, data: { email: null } });
      await tx.person.update({
        where: { id: owner.id },
        data: {
          email: owner.email ?? own.email,
          profile_image: owner.profile_image ?? own.profile_image,
          preferred_content_genre:
            owner.preferred_content_genre ?? own.preferred_content_genre,
        },
      });
      // updateMany (FK direta): o `connect` do Prisma em relação 1-1 desligaria
      // a conta que já estivesse na Person em vez de falhar.
      await tx.user.updateMany({
        where: { id: userId },
        data: { personId: owner.id },
      });
      await tx.person.delete({ where: { id: ownId } });
      return { personId: owner.id };
    });
  }
}
