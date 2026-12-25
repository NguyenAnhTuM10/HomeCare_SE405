/**
 * Layer controller: HTTP hồ sơ, ảnh và đặt kiểm định (spec §7).
 * Lấy người gọi từ JWT, chuyển DTO và mã tài nguyên xuống service kiểm quyền sở hữu.
 * Spring: @RestController. Đường đi: app người bán → đây → ResaleListingService, ResaleInspectionService,
 * ResalePhotoService.
 */
import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiHeader, ApiTags } from '@nestjs/swagger';
import { CachedMedia } from '../../../common/http/cached-media.decorator';
import { Authenticated } from '../../../common/http/authenticated.decorator';
import { Idempotent } from '../../../common/http/idempotency';
import { AuthenticatedUser, CurrentUser, Roles } from '../../identity';
import {
  BookResaleInspectionDto,
  CreateResaleListingDto,
  HideResaleListingDto,
  PublishResaleListingDto,
  UpdateResaleListingDto,
} from '../dto/resale.dto';
import { ResaleInspectionService } from '../service/resale-inspection.service';
import { ResaleListingService } from '../service/resale-listing.service';
import { RESALE_MAX_PHOTO_BYTES, ResalePhotoService } from '../service/resale-photo.service';

@ApiTags('resale')
@ApiBearerAuth()
@Controller('resale')
export class ResaleController {
  constructor(
    private readonly listings: ResaleListingService,
    private readonly photos: ResalePhotoService,
    private readonly inspections: ResaleInspectionService,
  ) {}

  @Get('options')
  @Roles('CUSTOMER')
  options() {
    return this.inspections.options();
  }

  @Post('photos')
  @Roles('CUSTOMER')
  @UseInterceptors(
    FileInterceptor('photo', {
      limits: { fileSize: RESALE_MAX_PHOTO_BYTES, files: 1, fields: 0 },
    }),
  )
  uploadPhoto(@CurrentUser() user: AuthenticatedUser, @UploadedFile() file?: { buffer: Buffer }) {
    return this.photos.uploadPhoto(user.id, file?.buffer);
  }

  @Post('my/listings')
  @Roles('CUSTOMER')
  create(@CurrentUser() user: AuthenticatedUser, @Body() body: CreateResaleListingDto) {
    return this.listings.create(user.id, body);
  }

  @Get('my/listings')
  @Roles('CUSTOMER')
  list(@CurrentUser() user: AuthenticatedUser) {
    return this.listings.list(user.id);
  }

  @Get('my/listings/:id')
  @Roles('CUSTOMER')
  detail(@CurrentUser() user: AuthenticatedUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.listings.detail(user.id, id);
  }

  @Patch('my/listings/:id')
  @Roles('CUSTOMER')
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: UpdateResaleListingDto,
  ) {
    return this.listings.update(user.id, id, body);
  }

  // §6.7: interceptor dùng cùng khóa để phát lại mã lịch khi app gửi lại yêu cầu.
  @Post('my/listings/:id/inspections')
  @Roles('CUSTOMER')
  @Idempotent('resale:inspection')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  book(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: BookResaleInspectionDto,
  ) {
    return this.inspections.book(user.id, id, body);
  }

  // §5, §7: người bán đăng lại và ẩn cùng một tin qua các lệnh trả về hồ sơ đã cập nhật.
  @Post('my/listings/:id/publish')
  @Roles('CUSTOMER')
  @HttpCode(200)
  publish(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: PublishResaleListingDto,
  ) {
    return this.listings.publish(user.id, id, body);
  }

  @Post('my/listings/:id/hide')
  @Roles('CUSTOMER')
  @HttpCode(200)
  hide(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: HideResaleListingDto,
  ) {
    return this.listings.hide(user.id, id, body);
  }

  @Get('inspections/:bookingId')
  @Roles('TECHNICIAN')
  technicianDetail(
    @CurrentUser() user: AuthenticatedUser,
    @Param('bookingId', new ParseUUIDPipe()) bookingId: string,
  ) {
    return this.inspections.technicianDetail(user.id, bookingId);
  }

  @Get('media/listing/:id/:photoId')
  @Authenticated()
  @CachedMedia()
  async listingPhoto(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('photoId', new ParseUUIDPipe()) photoId: string,
  ) {
    return new StreamableFile(await this.photos.listingPhoto(user, id, photoId), {
      type: 'image/jpeg',
    });
  }

  @Get('media/report/:reportId/:photoId')
  @Roles('ADMIN')
  @Header('Cache-Control', 'private, no-store')
  async reportPhoto(
    @CurrentUser() user: AuthenticatedUser,
    @Param('reportId', new ParseUUIDPipe()) reportId: string,
    @Param('photoId', new ParseUUIDPipe()) photoId: string,
  ) {
    return new StreamableFile(await this.photos.reportPhoto(user, reportId, photoId), {
      type: 'image/jpeg',
    });
  }

  @Get('media/inspection/:bookingId/:photoId')
  @Authenticated()
  @Header('Cache-Control', 'private, no-store')
  async inspectionPhoto(
    @CurrentUser() user: AuthenticatedUser,
    @Param('bookingId', new ParseUUIDPipe()) bookingId: string,
    @Param('photoId', new ParseUUIDPipe()) photoId: string,
  ) {
    return new StreamableFile(await this.photos.inspectionPhoto(user, bookingId, photoId), {
      type: 'image/jpeg',
    });
  }
}
