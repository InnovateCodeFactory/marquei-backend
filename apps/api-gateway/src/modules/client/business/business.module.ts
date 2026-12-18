import { Module } from '@nestjs/common';
import { HttpModule } from '@nestjs/axios';
import { OptionalAuthGuard } from '@app/shared/guards/optional-auth.guard';
import { BusinessController } from './business.controller';
import {
  FilterBusinessesUseCase,
  FindBusinessesByStateUseCase,
  FindNearbyBusinessesUseCase,
  FindRecommendedBusinessesUseCase,
  GetHomeSectionsUseCase,
  GetHomeFeedUseCase,
  GetAvailableTimesForServiceAndProfessionalUseCase,
  GetBusinessBySlugUseCase,
  GetBusinessOfferingsUseCase,
  GetBusinessPortfolioUseCase,
  GetBusinessProfessionalsUseCase,
  GetBusinessCategoriesUseCase,
  GetProfessionalsForAppointmentUseCase,
  GetServicesUseCase,
} from './use-cases';

@Module({
  controllers: [BusinessController],
  imports: [HttpModule],
  providers: [
    OptionalAuthGuard,
    FindNearbyBusinessesUseCase,
    FindRecommendedBusinessesUseCase,
    FindBusinessesByStateUseCase,
    GetHomeSectionsUseCase,
    GetHomeFeedUseCase,
    GetBusinessBySlugUseCase,
    GetBusinessOfferingsUseCase,
    GetBusinessPortfolioUseCase,
    GetBusinessProfessionalsUseCase,
    GetServicesUseCase,
    GetProfessionalsForAppointmentUseCase,
    GetAvailableTimesForServiceAndProfessionalUseCase,
    GetBusinessCategoriesUseCase,
    FilterBusinessesUseCase,
  ],
  exports: [GetAvailableTimesForServiceAndProfessionalUseCase],
})
export class BusinessModule {}
