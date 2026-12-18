import { PrismaService } from '@app/shared';
import { SendInAppNotificationDto } from '@app/shared/dto/messaging/in-app-notifications';
import { SendWelcomeMailDto } from '@app/shared/dto/messaging/mail-notifications';
import {
  DaysOfWeek,
  SendMailTypeEnum,
  SendWhatsAppTypeEnum,
} from '@app/shared/enum';
import { MESSAGING_QUEUES } from '@app/shared/modules/rmq/constants';
import { RmqService } from '@app/shared/modules/rmq/rmq.service';
import { HashingService } from '@app/shared/services';
import {
  BUSINESS_REMINDER_TYPE_DEFAULTS,
  BUSINESS_REMINDER_TYPES,
  getFirstName,
  hasProhibitedTerm,
  normalizeNotificationTemplate,
  slugifyBusinessName,
  validateBusinessOpeningHours,
  normalizePhoneNational,
  toWhatsAppNumber,
} from '@app/shared/utils';
import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { GeocodeAddressUseCase } from '../../business/use-cases/geocode-address.use-case';
import { CreateAccountDto } from '../dto/requests/create-account';

@Injectable()
export class CreateAccountUseCase {
  private readonly logger = new Logger(CreateAccountUseCase.name);
  private readonly FREE_TRIAL_DAYS = 14;
  private readonly daysOfWeek = [
    DaysOfWeek.SUNDAY,
    DaysOfWeek.MONDAY,
    DaysOfWeek.TUESDAY,
    DaysOfWeek.WEDNESDAY,
    DaysOfWeek.THURSDAY,
    DaysOfWeek.FRIDAY,
    DaysOfWeek.SATURDAY,
  ];

  constructor(
    private readonly prismaService: PrismaService,
    private readonly hashingService: HashingService,
    private readonly rmqService: RmqService,
    private readonly geocodeAddressUseCase: GeocodeAddressUseCase,
  ) {}

  async execute(registerDto: CreateAccountDto) {
    const trimValue = (value?: string | null) =>
      typeof value === 'string' ? value.trim() : value;

    const name = trimValue(registerDto.name);
    const email = trimValue(registerDto.email)?.toLowerCase();
    const password = registerDto.password;
    const documentNumber = trimValue(registerDto.documentNumber);
    const rawPhone = trimValue(registerDto.phone);
    const phone = rawPhone ? normalizePhoneNational(rawPhone) : rawPhone;
    if (rawPhone && !phone) throw new BadRequestException('Telefone inválido');
    const business = {
      ...registerDto.business,
      name: trimValue(registerDto.business?.name),
      zipCode: trimValue(registerDto.business?.zipCode),
      city: trimValue(registerDto.business?.city),
      street: trimValue(registerDto.business?.street),
      number: trimValue(registerDto.business?.number),
      complement: trimValue(registerDto.business?.complement),
      neighbourhood: trimValue(registerDto.business?.neighbourhood),
      uf: trimValue(registerDto.business?.uf),
      business_category_custom: trimValue(
        registerDto.business?.business_category_custom,
      ),
    };

    if (hasProhibitedTerm(name, 'user')) {
      throw new BadRequestException('Nome contém termos não permitidos');
    }

    if (hasProhibitedTerm(business.name, 'business')) {
      throw new BadRequestException(
        'Nome do estabelecimento contém termos não permitidos',
      );
    }

    validateBusinessOpeningHours(
      this.daysOfWeek.map((day, index) => ({
        day,
        closed: business.openingHours?.[index]?.closed,
        times: business.openingHours?.[index]?.times ?? [],
      })),
      { requireSevenDays: true },
    );

    const slug = slugifyBusinessName(business.name);

    const [
      existingUser,
      existingBusiness,
      mailValidation,
      phoneValidation,
      freeTrialPlan,
    ] = await Promise.all([
      this.prismaService.user.findUnique({
        where: { uq_user_email_type: { email, user_type: 'PROFESSIONAL' } },
        select: { id: true },
      }),
      this.prismaService.business.findUnique({
        where: { slug },
        select: { id: true },
      }),
      this.prismaService.mailValidation.findFirst({
        where: {
          email,
          type: SendMailTypeEnum.VALIDATION_CODE,
          validated: true,
          active: false,
          created_at: {
            gte: new Date(Date.now() - 15 * 60 * 1000), // 15 minutos
          },
        },
        select: { id: true },
      }),
      // Prova de posse do WhatsApp imposta no servidor (antes só o app impunha):
      // código validado para este número, tipo profissional, nos últimos 15 min.
      this.prismaService.whatsAppValidation.findFirst({
        where: {
          // App novo: prova vinculada ao id desta tentativa (um terceiro não
          // consegue reutilizar a validação de outra pessoa sem conhecê-lo).
          ...(registerDto.phone_validation_request_id && {
            request_id: registerDto.phone_validation_request_id,
          }),
          phone_number: (phone && toWhatsAppNumber(phone)) || '',
          type: SendWhatsAppTypeEnum.VALIDATION_CODE,
          user_type: 'PROFESSIONAL',
          validated: true,
          validated_at: {
            gte: new Date(Date.now() - 15 * 60 * 1000),
          },
        },
        select: { id: true },
      }),
      this.prismaService.plan.findFirst({
        where: { plan_id: 'free_trial' },
        select: { id: true },
      }),
    ]);

    if (!mailValidation) throw new BadRequestException('Email não validado');
    if (!phoneValidation)
      throw new BadRequestException('Telefone não validado');
    if (existingUser) throw new BadRequestException('Email já está em uso');
    if (existingBusiness)
      throw new BadRequestException('Negócio já cadastrado com esse nome');
    if (!freeTrialPlan)
      throw new BadRequestException('Plano FREE_TRIAL não configurado');

    const openingHours = this.daysOfWeek.map((day, index) => {
      const dayData = business.openingHours[index];
      return {
        day,
        times: dayData?.times ?? [],
        closed: dayData?.closed === true,
      };
    });

    const { latitude, longitude } = await this.resolveCoordinates(business);
    const hashedPassword = await this.hashingService.hash(password);

    const now = new Date();
    const trialEnd = new Date(
      now.getTime() + this.FREE_TRIAL_DAYS * 24 * 60 * 60 * 1000,
    );

    // Gravações essenciais numa única transação: ou cria tudo, ou nada.
    // Assim um retry após falha nunca encontra e-mail/slug "ocupados" por
    // uma conta parcial.
    let created: { professionalProfileId: string };
    try {
      created = await this.prismaService.$transaction(async (tx) => {
        const newBusiness = await tx.business.create({
          data: {
            slug,
            name: business.name,
            latitude,
            longitude,
            opening_hours: JSON.stringify(openingHours),
            zipCode: business.zipCode,
            city: business.city,
            street: business.street,
            number: business.number,
            complement: business.complement,
            neighbourhood: business.neighbourhood,
            uf: business.uf,
            public_type: business.publicType as any,
            owner: {
              create: {
                email,
                name,
                password: hashedPassword,
                user_type: 'PROFESSIONAL',
                document_number: documentNumber || null,
              },
            },
            BusinessCategory: {
              connect: { id: business.category },
            },
            ...(business.business_category_custom && {
              business_category_custom: business.business_category_custom,
            }),
            ...(business.placeType && {
              BusinessServiceType: {
                connect: { id: business.placeType },
              },
            }),
            BusinessReminderSettings: {
              create: BUSINESS_REMINDER_TYPES.map((type) => ({
                type,
                is_active: BUSINESS_REMINDER_TYPE_DEFAULTS[type].is_active,
                channels: BUSINESS_REMINDER_TYPE_DEFAULTS[type].channels,
                offsets_min_before:
                  BUSINESS_REMINDER_TYPE_DEFAULTS[type].offsets_min_before,
                timezone: BUSINESS_REMINDER_TYPE_DEFAULTS[type].timezone,
                message_template:
                  normalizeNotificationTemplate(
                    BUSINESS_REMINDER_TYPE_DEFAULTS[type].message_template,
                  ) ?? BUSINESS_REMINDER_TYPE_DEFAULTS[type].message_template,
              })),
            },
            BusinessSubscription: {
              create: {
                planId: freeTrialPlan.id,
                status: 'ACTIVE', // ou 'ACTIVE' se você preferir
                current_period_start: now,
                current_period_end: trialEnd,
                cancel_at_period_end: true,
                subscription_histories: {
                  create: {
                    action: 'CREATED',
                    previousPlanId: null,
                    newPlanId: freeTrialPlan.id,
                    reason: 'Free trial automático na criação do negócio',
                  },
                },
              },
            },
          },
          select: {
            id: true,
            owner: {
              select: {
                id: true,
              },
            },
          },
        });

        if (!newBusiness) {
          throw new BadRequestException('Failed to create business');
        }

        const professionalProfile = await tx.professionalProfile.create({
          data: {
            business: {
              connect: { id: newBusiness.id },
            },
            User: {
              connect: { id: newBusiness.owner.id },
            },
            phone,
          },
          select: {
            id: true,
          },
        });

        await tx.currentSelectedBusiness.create({
          data: {
            business: { connect: { id: newBusiness.id } },
            user: { connect: { id: newBusiness.owner.id } },
          },
        });

        return { professionalProfileId: professionalProfile.id };
      });
    } catch (error) {
      throw this.mapCreateError(error);
    }

    // Efeitos colaterais só depois do commit. Falha aqui (fila fora do ar)
    // não pode derrubar uma conta já criada: o retry bateria em "e-mail em uso".
    const sideEffects = await Promise.allSettled([
      this.withTimeout(
        this.rmqService.publishToQueue({
          routingKey:
            MESSAGING_QUEUES.IN_APP_NOTIFICATIONS.SEND_NOTIFICATION_QUEUE,
          payload: new SendInAppNotificationDto({
            title: 'Bem-vindo(a) ao Marquei!',
            body: `Olá ${getFirstName(name)}, seja bem-vindo(a) ao Marquei! Estamos felizes em tê-lo(a) conosco!`,
            professionalProfileId: created.professionalProfileId,
          }),
        }),
      ),
      this.withTimeout(
        this.rmqService.publishToQueue({
          payload: new SendWelcomeMailDto({
            to: email,
            firstName: getFirstName(name),
          }),
          routingKey:
            MESSAGING_QUEUES.MAIL_NOTIFICATIONS
              .SEND_WELCOME_PROFESSIONAL_MAIL_QUEUE,
        }),
      ),
    ]);
    sideEffects.forEach((result, index) => {
      if (result.status === 'rejected') {
        this.logger.error(
          `Falha ao publicar efeito colateral ${index} pós-cadastro: ${(result.reason as Error)?.message}`,
        );
      }
    });

    return null;
  }

  /**
   * Apps antigos enviam o pino escolhido pelo usuário: preserva. Sem o par,
   * geocodifica no servidor. Um só dos dois valores é payload inválido.
   * Nunca devolve coordenada nula (colunas NOT NULL, usadas em busca por
   * proximidade e rotas no app cliente).
   */
  private async resolveCoordinates(business: {
    latitude?: number;
    longitude?: number;
    street: string;
    number: string;
    city: string;
    uf: string;
    zipCode: string;
  }): Promise<{ latitude: number; longitude: number }> {
    const { latitude, longitude } = business;
    const hasLat = latitude !== undefined && latitude !== null;
    const hasLng = longitude !== undefined && longitude !== null;

    if (hasLat && hasLng) return { latitude, longitude };
    if (hasLat !== hasLng) {
      throw new BadRequestException('Localização inválida');
    }

    return this.geocodeAddressUseCase.executeForAccount({
      street: business.street,
      number: business.number,
      city: business.city,
      uf: business.uf,
      zipCode: business.zipCode,
    });
  }

  // O canal do RabbitMQ espera reconexão sem prazo: sem limite, a conta já
  // criada ficaria com a resposta pendurada e o retry cairia em "e-mail em uso".
  private withTimeout<T>(promise: Promise<T>, ms = 3000): Promise<T> {
    let timer: NodeJS.Timeout;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new Error(`publicação excedeu ${ms}ms`)),
        ms,
      );
    });
    return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
  }

  // Corrida entre checagem e create: a unique constraint vira erro de negócio.
  private mapCreateError(error: unknown): unknown {
    const code = (error as { code?: string })?.code;
    if (code !== 'P2002') return error;

    const target = String(
      (error as { meta?: { target?: unknown } })?.meta?.target ?? '',
    ).toLowerCase();
    if (target.includes('slug')) {
      return new BadRequestException('Negócio já cadastrado com esse nome');
    }
    if (target.includes('email')) {
      return new BadRequestException('Email já está em uso');
    }
    // Outra unique constraint: não rotular como e-mail duplicado.
    return error;
  }
}
