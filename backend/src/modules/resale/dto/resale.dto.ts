/**
 * Layer DTO: đưa hợp đồng strict từ shared vào ValidationPipe (spec §7).
 * Controller resale dùng các DTO này để loại trường ngoài hợp đồng.
 */
import {
  bookResaleInspectionSchema,
  createResaleListingSchema,
  hideResaleListingSchema,
  publishResaleListingSchema,
  recheckInspectionSchema,
  resaleMarketQuerySchema,
  submitInspectionReportSchema,
  updateResaleListingSchema,
} from '@homecare/shared';
import { createZodDto } from 'nestjs-zod';

export class CreateResaleListingDto extends createZodDto(createResaleListingSchema) {}
export class UpdateResaleListingDto extends createZodDto(updateResaleListingSchema) {}
export class BookResaleInspectionDto extends createZodDto(bookResaleInspectionSchema) {}
export class SubmitInspectionReportDto extends createZodDto(submitInspectionReportSchema) {}
export class RecheckInspectionDto extends createZodDto(recheckInspectionSchema) {}
export class PublishResaleListingDto extends createZodDto(publishResaleListingSchema) {}
export class HideResaleListingDto extends createZodDto(hideResaleListingSchema) {}
export class ResaleMarketQueryDto extends createZodDto(resaleMarketQuerySchema) {}
