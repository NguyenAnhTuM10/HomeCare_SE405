/**
 * Layer service: khách báo cáo tin (spec §6.6). Báo cáo không đổi trạng thái tin; chỉ admin mới quyết.
 * Spring: @Service. Đường đi: ResaleReportController → đây → ResaleModerationRepository.
 */
import { Injectable } from '@nestjs/common';
import type { CreateResaleReportInput } from '@homecare/shared';
import { AppException } from '../../../common/http/app.exception';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { ResaleChatRepository } from '../repository/resale-chat.repository';
import { ResaleModerationRepository } from '../repository/resale-moderation.repository';
import { ResaleRepository } from '../repository/resale.repository';
import { ResaleAccessService } from './resale-access.service';
import { ResalePhotoService } from './resale-photo.service';

@Injectable()
export class ResaleReportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly resale: ResaleRepository,
    private readonly chats: ResaleChatRepository,
    private readonly moderation: ResaleModerationRepository,
    private readonly access: ResaleAccessService,
    private readonly photos: ResalePhotoService,
  ) {}

  /**
   * Báo được khi tin đang hiện, hoặc khi người báo từng có cuộc trò chuyện về tin đó (mua xong tin đã ẩn vẫn báo được).
   * Không thấy tin: 404. Tin của mình: RESALE_OWN_LISTING. Báo lần hai, kể cả bấm song song: CONFLICT.
   * Ảnh phải do chính người báo tải lên; kiểm kho ảnh trước khi mở giao dịch.
   */
  async create(
    reporterId: string,
    listingId: string,
    input: CreateResaleReportInput,
  ): Promise<{ id: string }> {
    const photoKeys = input.photoKeys ?? [];
    await this.photos.assertPhotosUploaded(reporterId, photoKeys);
    return this.prisma.$transaction(async (tx) => {
      await this.access.assertAllowed(reporterId, tx);
      // §6.6: khóa tin để báo cáo trỏ đúng lượt kiểm định và không chen vào lúc admin xử lý.
      if (!(await this.resale.lockListing(listingId, null, tx)))
        throw AppException.notFound('Không tìm thấy tin đăng');
      const listing = await this.resale.findListing(listingId, tx);
      if (!listing) throw AppException.notFound('Không tìm thấy tin đăng');
      if (listing.sellerId === reporterId)
        throw AppException.conflict('RESALE_OWN_LISTING', 'Không thể báo cáo tin của chính bạn');
      // §6.6: người đã báo vẫn nhận 409 nếu tin rời chợ sau lần báo đầu.
      if (await this.moderation.hasReport(listingId, reporterId, tx))
        throw AppException.conflict('CONFLICT', 'Bạn đã báo cáo tin này');
      if (
        !(await this.resale.findMarketListing(listingId, new Date(), tx)) &&
        !(await this.chats.hasBuyerThread(listingId, reporterId, tx))
      )
        throw AppException.notFound('Không tìm thấy tin đăng');

      const report = await this.moderation.createReport(
        {
          listingId,
          reporterId,
          inspectionId: listing.currentInspectionId,
          reason: input.reason,
          description: input.description,
          photoKeys,
        },
        tx,
      );
      if (!report) throw AppException.conflict('CONFLICT', 'Bạn đã báo cáo tin này');
      return { id: report.id };
    });
  }
}
