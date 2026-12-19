import { CurrentUserDecorator } from '@app/shared/decorators/current-user.decorator';
import { ResponseHandlerService } from '@app/shared/services';
import { RequireCustomerPhoneGuard } from 'apps/api-gateway/src/shared/guards/require-customer-phone.guard';
import { AppRequest, CurrentUser } from '@app/shared/types/app-request';
import {
  Body,
  Controller,
  Get,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Response } from 'express';
import { CancelCustomerAppointmentDto } from './dto/requests/cancel-appointment.dto';
import { ClientConfirmAppointmentDto } from './dto/requests/confirm-appointment.dto';
import { CreateCustomerAppointmentDto } from './dto/requests/create-customer-appointment.dto';
import { CreateCustomerRecurringAppointmentDto } from './dto/requests/create-recurring-appointment.dto';
import { GetCustomerAppointmentsDto } from './dto/requests/get-customer-appointments.dto';
import {
  CancelCustomerAppointmentUseCase,
  ConfirmCustomerAppointmentUseCase,
  CreateAppointmentUseCase,
  CreateCustomerRecurringAppointmentUseCase,
  GetCustomerAppointmentsUseCase,
  GetNextAppointmentUseCase,
  RescheduleCustomerAppointmentUseCase,
} from './use-cases';
import { RescheduleCustomerAppointmentDto } from './dto/requests/reschedule-appointment.dto';

@Controller('client/customer-appointments')
@ApiTags('Clients - Customer Appointments')
export class CustomerAppointmentsController {
  constructor(
    private readonly responseHandler: ResponseHandlerService,
    private readonly createAppointmentUseCase: CreateAppointmentUseCase,
    private readonly createCustomerRecurringAppointmentUseCase: CreateCustomerRecurringAppointmentUseCase,
    private readonly getNextAppointmentUseCase: GetNextAppointmentUseCase,
    private readonly getCustomerAppointmentsUseCase: GetCustomerAppointmentsUseCase,
    private readonly confirmCustomerAppointmentUseCase: ConfirmCustomerAppointmentUseCase,
    private readonly cancelCustomerAppointmentUseCase: CancelCustomerAppointmentUseCase,
    private readonly rescheduleCustomerAppointmentUseCase: RescheduleCustomerAppointmentUseCase,
  ) {}

  @Post('create-appointment')
  @UseGuards(RequireCustomerPhoneGuard)
  @ApiOperation({ summary: 'Create a new customer appointment' })
  async createAppointment(
    @Res() res: Response,
    @Body() payload: CreateCustomerAppointmentDto,
    @Req() req: AppRequest,
  ) {
    return await this.responseHandler.handle({
      method: () => this.createAppointmentUseCase.execute(payload, req),
      res,
      successStatus: 201,
    });
  }

  @Post('create-recurring-appointment')
  @UseGuards(RequireCustomerPhoneGuard)
  @ApiOperation({ summary: 'Create recurring appointments for the customer' })
  async createRecurringAppointment(
    @Res() res: Response,
    @Body() payload: CreateCustomerRecurringAppointmentDto,
    @Req() req: AppRequest,
  ) {
    return await this.responseHandler.handle({
      method: () =>
        this.createCustomerRecurringAppointmentUseCase.execute(payload, req),
      res,
      successStatus: 201,
    });
  }

  @Get('next-appointment')
  @ApiOperation({ summary: 'Get upcoming appointments for the customer' })
  async getNextAppointment(@Res() res: Response, @Req() req: AppRequest) {
    return await this.responseHandler.handle({
      method: () => this.getNextAppointmentUseCase.execute(req),
      res,
    });
  }

  @Post('confirm-appointment')
  @ApiOperation({ summary: 'Confirm a pending appointment (customer)' })
  async confirmAppointment(
    @Res() res: Response,
    @Body() body: ClientConfirmAppointmentDto,
    @Req() req: AppRequest,
  ) {
    return await this.responseHandler.handle({
      method: () => this.confirmCustomerAppointmentUseCase.execute(body, req),
      res,
      successStatus: 201,
    });
  }

  @Post('cancel-appointment')
  @ApiOperation({ summary: 'Cancel an appointment (customer)' })
  async cancelAppointment(
    @Res() res: Response,
    @Body() body: CancelCustomerAppointmentDto,
    @Req() req: AppRequest,
  ) {
    return await this.responseHandler.handle({
      method: () => this.cancelCustomerAppointmentUseCase.execute(body, req),
      res,
      successStatus: 201,
    });
  }

  @Post('reschedule-appointment')
  @ApiOperation({ summary: 'Reschedule an appointment (customer)' })
  async rescheduleAppointment(
    @Res() res: Response,
    @Body() body: RescheduleCustomerAppointmentDto,
    @Req() req: AppRequest,
  ) {
    return await this.responseHandler.handle({
      method: () => this.rescheduleCustomerAppointmentUseCase.execute(body, req),
      res,
      successStatus: 201,
    });
  }

  @Get('appointments')
  @ApiOperation({ summary: 'Get all appointments for the customer' })
  async getAppointments(
    @Res() res: Response,
    @CurrentUserDecorator() user: CurrentUser,
    @Query() query: GetCustomerAppointmentsDto,
  ) {
    return await this.responseHandler.handle({
      method: () => this.getCustomerAppointmentsUseCase.execute(query, user),
      res,
    });
  }
}
