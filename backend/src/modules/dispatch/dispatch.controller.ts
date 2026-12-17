import { Body, Controller, Param, ParseUUIDPipe, Put, HttpCode } from '@nestjs/common';
import { createZodDto } from 'nestjs-zod';
import { declineOfferSchema } from '@homecare/shared';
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
