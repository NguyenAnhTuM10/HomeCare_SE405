/**
 * Layer controller: khách báo cáo tin (spec §6.6, §7).
 * Spring: @RestController. Đường đi: app người mua → đây → ResaleReportService.
 */
import { Body, Controller, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AuthenticatedUser, CurrentUser, Roles } from '../../identity';
import { CreateResaleReportDto } from '../dto/resale-admin.dto';
import { ResaleReportService } from '../service/resale-report.service';

@ApiTags('resale')
@ApiBearerAuth()
@Roles('CUSTOMER')
@Controller('resale/listings/:id/reports')
export class ResaleReportController {
  constructor(private readonly reports: ResaleReportService) {}

  @Post()
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: CreateResaleReportDto,
  ) {
    return this.reports.create(user.id, id, body);
  }
}
