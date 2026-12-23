/**
 * Layer controller: API ảnh kiểm định và nộp phiếu dành cho KTV (spec §6.2, §7).
 * Kiểm vai trò và body HTTP; service kiểm phân công và xử lý giao dịch.
 * Spring: @RestController. Đường đi: app KTV → đây → ResaleInspectionService (phiếu, ảnh) hoặc ResaleRepairService
 * (kiểm lại).
 */
import {
  Body,
  Controller,
  Param,
  ParseUUIDPipe,
  Post,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiHeader, ApiTags } from '@nestjs/swagger';
import { Idempotent } from '../../../common/http/idempotency';
import { AuthenticatedUser, CurrentUser, Roles } from '../../identity';
import { RecheckInspectionDto, SubmitInspectionReportDto } from '../dto/resale.dto';
import { ResaleInspectionService } from '../service/resale-inspection.service';
import { RESALE_MAX_PHOTO_BYTES } from '../service/resale-photo.service';
import { ResaleRepairService } from '../service/resale-repair.service';

@ApiTags('resale')
@ApiBearerAuth()
@Controller('resale/inspections/:bookingId')
export class ResaleInspectionController {
  constructor(
    private readonly inspections: ResaleInspectionService,
    private readonly repairs: ResaleRepairService,
  ) {}

  @Post('photos')
  @Roles('TECHNICIAN')
  @UseInterceptors(
    FileInterceptor('photo', {
      limits: { fileSize: RESALE_MAX_PHOTO_BYTES, files: 1, fields: 0 },
    }),
  )
  uploadPhoto(
    @CurrentUser() user: AuthenticatedUser,
    @Param('bookingId', new ParseUUIDPipe()) bookingId: string,
    @UploadedFile() file?: { buffer: Buffer },
  ) {
    return this.inspections.uploadInspectionPhoto(user.id, bookingId, file?.buffer);
  }

  // §6.4: phát lại kết quả theo khóa để thao tác thử lại không cộng phí lần nữa.
  @Post('report')
  @Roles('TECHNICIAN')
  @Idempotent('resale:report')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  report(
    @CurrentUser() user: AuthenticatedUser,
    @Param('bookingId', new ParseUUIDPipe()) bookingId: string,
    @Body() body: SubmitInspectionReportDto,
  ) {
    return this.inspections.submitReport(user.id, bookingId, body);
  }

  // §6.2: nộp kết quả lần hai sau khi người bán duyệt sửa; mỗi lượt chỉ một lần.
  @Post('recheck')
  @Roles('TECHNICIAN')
  @Idempotent('resale:recheck')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  recheck(
    @CurrentUser() user: AuthenticatedUser,
    @Param('bookingId', new ParseUUIDPipe()) bookingId: string,
    @Body() body: RecheckInspectionDto,
  ) {
    return this.repairs.recheck(user.id, bookingId, body);
  }
}
