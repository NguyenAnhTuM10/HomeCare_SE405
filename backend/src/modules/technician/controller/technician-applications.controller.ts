/** API công khai và API xét duyệt admin theo spec đơn KTV §3. */
import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import {
  rejectTechnicianApplicationSchema,
  submitTechnicianApplicationSchema,
  technicianApplicationsQuerySchema,
} from '@homecare/shared';
import type { Request } from 'express';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { Public } from '../../../common/http/public.decorator';
import { requestMeta } from '../../../common/http/request-meta';
import { CurrentUser, Roles, type AuthenticatedUser } from '../../identity';
import { TechnicianApplicationService } from '../service/technician-application.service';

class SubmitApplicationDto extends createZodDto(submitTechnicianApplicationSchema) {}
class ListApplicationsDto extends createZodDto(technicianApplicationsQuerySchema) {}
class ApproveApplicationDto extends createZodDto(z.object({}).strict().default({})) {}
class RejectApplicationDto extends createZodDto(rejectTechnicianApplicationSchema) {}

@ApiTags('technician-applications')
@Controller('technician-applications')
export class TechnicianApplicationsController {
  constructor(private readonly applications: TechnicianApplicationService) {}

  @Public()
  @Throttle({ default: { limit: 5, ttl: 3_600_000 } })
  @HttpCode(HttpStatus.ACCEPTED)
  @Post()
  submit(@Body() body: SubmitApplicationDto) {
    return this.applications.submit(body);
  }
}

@ApiTags('admin')
@ApiBearerAuth()
@Roles('ADMIN')
@Controller('admin/technician-applications')
export class AdminTechnicianApplicationsController {
  constructor(private readonly applications: TechnicianApplicationService) {}

  @Get()
  list(@Query() query: ListApplicationsDto) {
    return this.applications.list(query);
  }

  @HttpCode(HttpStatus.OK)
  @Post(':id/approve')
  approve(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() _body: ApproveApplicationDto,
    @Req() req: Request,
  ) {
    return this.applications.approve(actor, id, requestMeta(req));
  }

  @HttpCode(HttpStatus.OK)
  @Post(':id/reject')
  reject(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: RejectApplicationDto,
    @Req() req: Request,
  ) {
    return this.applications.reject(actor, id, body.reason, requestMeta(req));
  }
}
