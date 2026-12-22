/**
 * Layer controller (HC-63): API khiếu nại cho admin (`@Roles('ADMIN')`, khách gọi nhận 403).
 * Gọi DisputeAdminService; Idempotency-Key bắt buộc ở route giải quyết vì nó có thể hoàn tiền.
 */
import {
  Body,
  Controller,
  Get,
  Header,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  StreamableFile,
} from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiTags } from '@nestjs/swagger';
import type { Dispute, DisputeDetail, DisputeList } from '@homecare/shared';
import { Idempotent } from '../../../common/http/idempotency';
import { AuthenticatedUser, CurrentUser, Roles } from '../../identity';
import { DisputeListQueryDto, RejectDisputeDto, ResolveDisputeDto } from '../dto/dispute.dto';
import { DisputeAdminService } from '../service/dispute-admin.service';

@ApiTags('admin-disputes')
@ApiBearerAuth()
@Roles('ADMIN')
@Controller('admin/disputes')
export class AdminDisputeController {
  constructor(private readonly disputes: DisputeAdminService) {}

  @Get()
  list(@Query() query: DisputeListQueryDto): Promise<DisputeList> {
    return this.disputes.list(query);
  }

  @Get(':id')
  get(@Param('id', new ParseUUIDPipe()) id: string): Promise<DisputeDetail> {
    return this.disputes.get(id);
  }

  @Get(':id/photos/:photoId')
  @Header('Cache-Control', 'private, no-store')
  async photo(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('photoId', new ParseUUIDPipe()) photoId: string,
  ): Promise<StreamableFile> {
    return new StreamableFile(await this.disputes.photo(id, photoId), { type: 'image/jpeg' });
  }

  @Post(':id/review')
  @HttpCode(HttpStatus.OK)
  review(
    @CurrentUser() admin: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<Dispute> {
    return this.disputes.review(admin, id);
  }

  @Post(':id/resolve')
  @HttpCode(HttpStatus.OK)
  @Idempotent('dispute:resolve')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  resolve(
    @CurrentUser() admin: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Headers('idempotency-key') idempotencyKey: string,
    @Body() body: ResolveDisputeDto,
  ): Promise<Dispute> {
    return this.disputes.resolve(admin, id, body, idempotencyKey);
  }

  @Post(':id/reject')
  @HttpCode(HttpStatus.OK)
  reject(
    @CurrentUser() admin: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: RejectDisputeDto,
  ): Promise<Dispute> {
    return this.disputes.reject(admin, id, body);
  }
}
