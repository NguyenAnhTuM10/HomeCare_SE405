/**
 * Layer controller (HC-63): API khiếu nại của khách. Tải ảnh, mở khiếu nại, xem danh sách và chi tiết của chính mình.
 * Chủ sở hữu luôn lấy từ JWT (@CurrentUser), client không gửi customerId. Sai chủ trả 404 ở service.
 */
import {
  Body,
  Controller,
  Get,
  Header,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiHeader, ApiTags } from '@nestjs/swagger';
import {
  technicianReportPhotoMaxBytes,
  type Dispute,
  type DisputeDetail,
  type DisputeList,
  type DisputePhotoUpload,
} from '@homecare/shared';
import { Authenticated } from '../../../common/http/authenticated.decorator';
import { Idempotent } from '../../../common/http/idempotency';
import { AuthenticatedUser, CurrentUser, Roles } from '../../identity';
import { CreateDisputeDto, DisputeListQueryDto } from '../dto/dispute.dto';
import { DisputeService } from '../service/dispute.service';

@ApiTags('disputes')
@ApiBearerAuth()
@Controller('disputes')
export class DisputeController {
  constructor(private readonly disputes: DisputeService) {}

  @Post('photos')
  @Roles('CUSTOMER')
  @UseInterceptors(
    FileInterceptor('photo', {
      limits: { fileSize: technicianReportPhotoMaxBytes, files: 1, fields: 0 },
    }),
  )
  uploadPhoto(
    @CurrentUser() user: AuthenticatedUser,
    @UploadedFile() file?: { buffer: Buffer },
  ): Promise<DisputePhotoUpload> {
    return this.disputes.uploadPhoto(user.id, file?.buffer);
  }

  // Mọi vai trò đều vào được route để service trả 404 (không phải 403) cho người không sở hữu lịch,
  // nên thợ hay khách khác không phân biệt được "lịch không tồn tại" với "lịch của người khác".
  @Post()
  @Authenticated()
  @Idempotent('dispute:create')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  open(@CurrentUser() user: AuthenticatedUser, @Body() body: CreateDisputeDto): Promise<Dispute> {
    return this.disputes.open(user.id, body);
  }

  // Khai báo trước `:id` để "me" không bị hiểu là id.
  @Get('me')
  @Roles('CUSTOMER')
  listMine(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: DisputeListQueryDto,
  ): Promise<DisputeList> {
    return this.disputes.listMine(user.id, query);
  }

  @Get(':id')
  @Authenticated()
  get(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<DisputeDetail> {
    return this.disputes.getMine(user.id, id);
  }

  @Get(':id/photos/:photoId')
  @Authenticated()
  @Header('Cache-Control', 'private, no-store')
  async photo(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('photoId', new ParseUUIDPipe()) photoId: string,
  ): Promise<StreamableFile> {
    return new StreamableFile(await this.disputes.photo(user.id, id, photoId), {
      type: 'image/jpeg',
    });
  }
}
