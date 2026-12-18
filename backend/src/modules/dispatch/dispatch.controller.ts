import { Get, Body, Controller, Param, ParseUUIDPipe, Put, HttpCode } from '@nestjs/common';
import { ZodValidationPipe, createZodDto } from 'nestjs-zod';
import { type AdminDispatch, adminDispatchSchema, declineOfferSchema } from '@homecare/shared';
import { CurrentUser, Roles, type AuthenticatedUser } from '../identity';
import { DispatchHandler } from './dispatch.handler';

class DeclineDto extends createZodDto(declineOfferSchema) {}
@Controller('technician/jobs')
@Roles('TECHNICIAN')
export class DispatchController {
  constructor(private readonly handler: DispatchHandler) {}
  @Put(':bookingId/decline')
  @HttpCode(204)
  decline(
    @CurrentUser() user: AuthenticatedUser,
    @Param('bookingId', ParseUUIDPipe) bookingId: string,
    @Body() body: DeclineDto,
  ) {
    return this.handler.finish(bookingId.toLowerCase(), {
      kind: 'decline',
      technicianId: user.id,
      offerExpiresAt: body.offerExpiresAt,
    });
  }
}

@Controller('admin/dispatch')
@Roles('ADMIN')
export class AdminDispatchController {
  constructor(private readonly handler: DispatchHandler) {}
  @Get() queue() {
    return this.handler.queue();
  }
  @Get(':id/candidates') candidates(@Param('id', ParseUUIDPipe) id: string) {
    return this.handler.candidates(id.toLowerCase());
  }
  @Put(':id')
  @HttpCode(204)
  assign(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(adminDispatchSchema)) body: AdminDispatch,
  ) {
    return this.handler.assign(id.toLowerCase(), user.id, body);
  }
}
