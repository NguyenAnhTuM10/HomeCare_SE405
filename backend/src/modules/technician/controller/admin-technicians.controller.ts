import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import {
  adminTechniciansQuerySchema,
  createTechnicianSchema,
  updateTechnicianSchema,
  type AdminTechniciansQuery,
} from '@homecare/shared';
import type { Request } from 'express';
import { createZodDto } from 'nestjs-zod';
import { requestMeta } from '../../../common/http/request-meta';
import { CurrentUser, Roles, type AuthenticatedUser } from '../../identity';
import { AdminTechnicianService } from '../service/admin-technician.service';

class AdminTechniciansQueryDto extends createZodDto(adminTechniciansQuerySchema) {}
class CreateTechnicianDto extends createZodDto(createTechnicianSchema) {}
class UpdateTechnicianDto extends createZodDto(updateTechnicianSchema) {}

@ApiTags('admin')
@ApiBearerAuth()
@Roles('ADMIN')
@Controller('admin/technicians')
export class AdminTechniciansController {
  constructor(private readonly technicians: AdminTechnicianService) {}

  @Get()
  list(@Query() query: AdminTechniciansQueryDto) {
    return this.technicians.list(query as AdminTechniciansQuery);
  }

  @Post()
  create(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() body: CreateTechnicianDto,
    @Req() req: Request,
  ) {
    return this.technicians.create(actor, body, requestMeta(req));
  }

  @Patch(':id')
  update(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: UpdateTechnicianDto,
    @Req() req: Request,
  ) {
    return this.technicians.update(actor, id, body, requestMeta(req));
  }
}
