import { IsPublic } from '@app/shared/decorators/isPublic.decorator';
import { PAYMENT_QUEUES } from '@app/shared/modules/rmq/constants';
import { RmqService } from '@app/shared/modules/rmq/rmq.service';
import { ResponseHandlerService } from '@app/shared/services';
import {
  Body,
  Controller,
  Get,
  GoneException,
  Logger,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import { Request, Response } from 'express';
import { RevenueCatWebhookGuard } from './revenuecat-webhook.guard';

@Controller('webhooks')
@IsPublic()
@SkipThrottle()
@ApiExcludeController()
export class WebhooksController {
  private readonly logger = new Logger(WebhooksController.name);
  constructor(
    private readonly responseHandler: ResponseHandlerService,

    private readonly rmqService: RmqService,
  ) {}

  /**
   * Desativado em 2026-12-17: o Marquei só usa o RevenueCat. A rota respondia
   * sem autenticar e repassava qualquer corpo para a fila de pagamento. Para
   * reativar: verificar a assinatura sobre o corpo cru
   * (`constructEventAsync` com `STRIPE_WEBHOOK_SECRET`) ANTES de publicar,
   * deduplicar por `event.id` e cobrir com teste (ver known-debt D2).
   */
  @Post('stripe')
  handleStripeWebhook(): never {
    throw new GoneException('Stripe webhook is disabled');
  }

  @Get('stripe/success')
  async handleStripeSuccess(@Res() res: Response) {
    return res.redirect('exp://192.168.15.84:8081/--/success');
  }

  @Post('revenuecat')
  @UseGuards(RevenueCatWebhookGuard)
  async handleRevenueCatWebhook(
    @Req() req: Request,
    @Res() res: Response,
    @Body() body: any,
  ) {
    // Só tipo e id do evento: o corpo traz id de usuário e dados de compra.
    this.logger.log(
      `Webhook RevenueCat recebido: tipo=${body?.event?.type ?? 'desconhecido'} id=${body?.event?.id ?? 'sem-id'}`,
    );
    return await this.responseHandler.handle({
      method: () =>
        this.rmqService.publishToQueue({
          payload: body,
          routingKey: PAYMENT_QUEUES.WEBHOOKS.REVENUE_CAT_WEBHOOK_HANDLER_QUEUE,
        }),
      res,
    });
  }
}
