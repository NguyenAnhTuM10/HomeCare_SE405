/**
 * Layer service: tạo, đọc và sửa hồ sơ của người bán (spec §4.1, §5, §6.7).
 * Controller gọi service để khóa tin trước khi xét thay đổi và ghi dấu vết cùng transaction.
 * Spring: @Service. Đường đi: ResaleController → đây → domain (luật) → ResaleRepository → mapper.
 */
import { Inject, Injectable, Optional } from '@nestjs/common';
import {
  assertNotInDebt,
  SELLER_BALANCE,
  type SellerBalance,
} from '../../../common/market/seller-balance';
import { isInspectedCategory, RESALE_SELF_DECLARED_PHOTOS_MIN } from '@homecare/shared';
import { modelKey } from '../../../common/market/model-key';
import { ProfileService } from '../../profile';
import type {
  CreateResaleListingInput,
  HideResaleListingInput,
  PublishResaleListingInput,
  ResaleListing,
  UpdateResaleListingInput,
} from '@homecare/shared';
import { AppException } from '../../../common/http/app.exception';
import { PrismaService, type DbClient } from '../../../common/prisma/prisma.service';
import { assertContentAllowed } from '../../../common/text/content-check';
import { Prisma } from '../../../generated/prisma/client';
import { CatalogService } from '../../catalog';
import { IdentityAccountService } from '../../identity';
import { canPublish } from '../domain/inspection-grade';
import { assertListingTransition } from '../domain/listing.state';
import { planListingEdit } from '../domain/listing-edit';
import { itemSnapshot, toListing } from '../mapper/resale.mapper';
import { ResaleRepository } from '../repository/resale.repository';
import { ReportExpiryService } from './report-expiry.service';
import { ResaleAccessService } from './resale-access.service';
import { ResaleHistoryService } from './resale-history.service';
import { ResaleOfferService } from './resale-offer.service';
import { ResalePhotoService, deferPhotoError } from './resale-photo.service';

type ListingEditPlan = NonNullable<ReturnType<typeof planListingEdit>>;
type ListingRow = NonNullable<Awaited<ReturnType<ResaleRepository['findOwnedById']>>>;

const missingListing = () => AppException.notFound('Không tìm thấy tin đăng');
const invalidEdit = () =>
  AppException.conflict('RESALE_INVALID_TRANSITION', 'Không thể sửa tin ở trạng thái hiện tại');

@Injectable()
export class ResaleListingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly resale: ResaleRepository,
    private readonly photos: ResalePhotoService,
    private readonly history: ResaleHistoryService,
    private readonly catalog: CatalogService,
    private readonly accounts: IdentityAccountService,
    private readonly expiry: ReportExpiryService,
    private readonly offers: ResaleOfferService,
    private readonly access: ResaleAccessService,
    private readonly profile: ProfileService,
    @Optional() @Inject(SELLER_BALANCE) private readonly balance?: SellerBalance,
  ) {}

  async list(sellerId: string): Promise<ResaleListing[]> {
    const rows = await this.resale.listOwned(sellerId);
    // §6.2: nhiều tin có thể dùng chung mẫu; chỉ đọc mỗi phiên bản một lần trong request.
    const templateIds = new Set(
      rows.flatMap(({ currentInspection }) =>
        currentInspection?.issuedAt ? [currentInspection.checklistTemplateId] : [],
      ),
    );
    const labels = new Map(
      await Promise.all(
        [...templateIds].map(async (id) => [id, await this.labelsFor(id)] as const),
      ),
    );
    return rows.map((row) =>
      toListing(row, labels.get(row.currentInspection?.checklistTemplateId ?? '') ?? new Map()),
    );
  }

  async detail(sellerId: string, id: string): Promise<ResaleListing> {
    const row = await this.resale.findOwnedById(id, sellerId);
    // §7: trả 404 như tin không tồn tại để người khác không dò được mã tin.
    if (!row) throw missingListing();
    return this.response(row);
  }

  async create(sellerId: string, input: CreateResaleListingInput): Promise<ResaleListing> {
    // Cùng bộ lọc với Cộng đồng: hàng cấm, lời thô tục không lên Chợ được (community.md mục 5).
    assertContentAllowed(input.title, input.description, input.brand, input.model);
    await this.photos.assertPhotosUploaded(sellerId, input.photoKeys);
    return this.prisma.$transaction(async (tx) => {
      await this.access.assertAllowed(sellerId, tx);
      const row = await this.resale.createListing(
        {
          ...input,
          brand: input.brand ?? '',
          model: input.model ?? '',
          hasInvoice: input.hasInvoice ?? false,
          title: isInspectedCategory(input.category) ? null : input.title,
          condition: isInspectedCategory(input.category) ? null : input.condition,
          modelKey: modelKey(input.brand ?? '', input.model ?? null),
          description: input.description || null,
          sellerId,
          warrantyUntil: input.warrantyUntil ? new Date(input.warrantyUntil) : null,
        },
        tx,
      );
      await this.history.record(
        {
          listingId: row.id,
          from: null,
          to: row.status,
          actorId: sellerId,
          reason: 'listing_created',
        },
        tx,
      );
      return toListing(row, new Map());
    });
  }

  async update(
    sellerId: string,
    id: string,
    input: UpdateResaleListingInput,
  ): Promise<ResaleListing> {
    assertContentAllowed(input.title, input.description, input.brand, input.model);
    const prepare = async (tx: DbClient) => {
      await this.access.assertAllowed(sellerId, tx);
      const current = await this.lockOwnedListing(id, sellerId, tx);
      assertEditable(current);
      const plan = planListingEdit(
        {
          ...itemSnapshot(current),
          title: current.title,
          condition: current.condition,
          status: current.status,
          askingPrice: current.askingPrice,
          description: current.description,
        },
        input,
      );
      if (!plan) throw invalidEdit();
      return { current, plan };
    };

    // §6.7: nếu không cần hỏi kho, ghi ngay trong giao dịch đang giữ khóa.
    const first = await this.prisma.$transaction(async (tx) => {
      const { current, plan } = await prepare(tx);
      if (plan.needsPhotoCheck && input.photoKeys) return { checkKeys: input.photoKeys };
      return this.saveEdit(current, input, plan, tx);
    });
    if (!('checkKeys' in first)) return this.response(first);

    const photoError = await this.photos
      .assertPhotosUploaded(sellerId, first.checkKeys)
      .catch(deferPhotoError);
    const row = await this.prisma.$transaction(async (tx) => {
      // §6.7: trong lúc chờ kho, quyền, trạng thái và nhu cầu kiểm ảnh có thể thay đổi.
      const { current, plan } = await prepare(tx);
      if (plan.needsPhotoCheck && photoError) throw photoError;
      return this.saveEdit(current, input, plan, tx);
    });
    return this.response(row);
  }

  // §6.7: khóa tin trước, nên sửa hồ sơ và đặt kiểm định không thể xen vào nhau.
  private async lockOwnedListing(id: string, sellerId: string, tx: DbClient) {
    if (!(await this.resale.lockListing(id, sellerId, tx))) throw missingListing();
    const current = await this.resale.findOwnedById(id, sellerId, tx);
    if (!current) throw missingListing();
    return current;
  }

  private async saveEdit(
    current: ListingRow,
    input: UpdateResaleListingInput,
    plan: ListingEditPlan,
    tx: DbClient,
  ) {
    const { identityChanged, papersChanged, priceChanged, descriptionChanged } = plan;
    if (!identityChanged && !papersChanged && !priceChanged && !descriptionChanged) return current;
    const { id, sellerId } = current;
    const data = await this.prepareUpdateAndInvalidateReport(current, input, plan, tx);
    const updated = await this.resale.updateListing(id, data, tx);
    // §6.9: đóng giá cũ cùng giao dịch khi đổi giá hoặc bỏ phiếu hiện tại.
    if (priceChanged || (identityChanged && current.currentInspectionId))
      await this.offers.closeForListing(id, tx);
    await this.history.record(
      {
        listingId: id,
        from: current.status,
        to: updated.status,
        actorId: sellerId,
        reason: 'listing_updated',
      },
      tx,
    );
    return updated;
  }

  private async prepareUpdateAndInvalidateReport(
    current: ListingRow,
    input: UpdateResaleListingInput,
    { identityChanged, papersChanged }: ListingEditPlan,
    tx: DbClient,
  ) {
    const { warrantyUntil, description } = input;
    const data: Prisma.ResaleListingUncheckedUpdateInput = {
      ...input,
      modelKey: modelKey(input.brand ?? current.brand, input.model ?? current.model),
      // Mô tả bỏ trống thì lưu null để người xem không thấy khối rỗng.
      description: description === undefined ? undefined : description || null,
      warrantyUntil:
        warrantyUntil === undefined
          ? undefined
          : warrantyUntil === null
            ? null
            : new Date(warrantyUntil),
    };
    // Máy kiểm trượt hoặc đang bị khiếu nại không được đổi sang nhóm tự khai để đăng lách.
    if (
      isInspectedCategory(current.category) &&
      input.category &&
      !isInspectedCategory(input.category)
    )
      throw AppException.conflict(
        'RESALE_INVALID_TRANSITION',
        'Tin này thuộc nhóm phải kiểm định nên không đổi sang nhóm tự khai được',
      );
    if (isInspectedCategory(input.category ?? current.category)) {
      if (!(input.brand ?? current.brand) || !(input.model ?? current.model))
        throw new AppException('VALIDATION_FAILED', 'Cần nhập hãng và model của máy', 400);
      Object.assign(data, { title: null, condition: null });
    }
    // §5, §6.3: đổi nhận dạng thì vô hiệu phiếu; đổi giấy tờ chỉ bỏ hai nhãn đối chiếu.
    if (identityChanged && current.status !== 'DRAFT') {
      assertListingTransition(current.status, 'DRAFT');
      if (current.currentInspectionId) {
        await this.resale.updateInspection(
          current.currentInspectionId,
          { invalidatedAt: new Date() },
          tx,
        );
      }
      Object.assign(data, {
        status: 'DRAFT',
        ward: null,
        district: null,
        city: null,
        currentInspectionId: null,
        serialKey: null,
        hiddenReason: null,
        publishedAt: null,
      });
    }
    if (papersChanged || identityChanged)
      Object.assign(data, { invoiceVerified: false, warrantyVerified: false });
    return data;
  }

  async publish(
    sellerId: string,
    id: string,
    { askingPrice, addressId }: PublishResaleListingInput,
  ) {
    // Đọc tài khoản trước khi mở giao dịch: identity dùng kết nối riêng, đọc lồng bên trong sẽ giữ
    // hai kết nối cùng lúc và dễ cạn pool khi nhiều người đăng tin.
    const { phone } = await this.accounts.getAccount(sellerId);
    await assertNotInDebt(sellerId, this.balance);
    const address = addressId
      ? await this.profile.getOwnedAddress(sellerId, addressId)
      : (await this.profile.listAddresses(sellerId)).find((address) => address.isDefault);
    if (addressId && !address) throw AppException.notFound('Không tìm thấy địa chỉ');
    const row = await this.prisma.$transaction(async (tx) => {
      await this.access.assertAllowed(sellerId, tx);
      // §5, §7: khóa tin của đúng chủ trước, rồi kiểm trạng thái, hạn phiếu và số liên hệ.
      const current = await this.lockOwnedListing(id, sellerId, tx);
      if (current.suspended)
        throw AppException.conflict('RESALE_SUSPENDED', 'Tin đang bị tạm treo');
      assertEditable(current);
      const inspected = isInspectedCategory(current.category);
      assertListingTransition(current.status, 'PUBLISHED', !inspected);
      if (
        !inspected &&
        (!current.title ||
          !current.condition ||
          current.photoKeys.length < RESALE_SELF_DECLARED_PHOTOS_MIN)
      )
        throw new AppException('VALIDATION_FAILED', 'Cần tên, tình trạng và ít nhất 3 ảnh', 400);

      const report = current.currentInspection;
      if (
        inspected &&
        (!report?.issuedAt ||
          !report.grade ||
          !canPublish(report.grade) ||
          report.invalidatedAt ||
          !report.expiresAt ||
          report.expiresAt.getTime() <= Date.now())
      ) {
        throw AppException.conflict('RESALE_REPORT_EXPIRED', 'Phiếu kiểm định không còn hiệu lực');
      }

      // §6.1: phiếu đang bị khiếu nại thì tin tạm treo, chờ admin kết luận.
      if (inspected && report?.disputeOpen)
        throw AppException.conflict(
          'RESALE_SUSPENDED',
          'Tin tạm treo vì khiếu nại phiếu kiểm định chưa xử lý xong',
        );

      if (inspected && !phone?.trim())
        throw AppException.conflict(
          'RESALE_PHONE_REQUIRED',
          'Bạn cần thêm số điện thoại trước khi đăng tin',
        );

      await this.releaseExpiredSerial(current, tx);
      if (current.askingPrice !== askingPrice) await this.offers.closeForListing(id, tx);

      // §6.7: index duy nhất phân xử cả hai transaction đăng hai tin khác nhau cùng lúc.
      let updated: ListingRow;
      try {
        updated = await this.resale.updateListing(
          id,
          {
            status: 'PUBLISHED',
            askingPrice,
            publishedAt: new Date(),
            modelKey: modelKey(current.brand, current.model),
            hiddenReason: null,
            ...(!inspected && address
              ? { ward: address.ward, district: address.district, city: address.city }
              : {}),
          },
          tx,
        );
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')
          throw AppException.conflict(
            'RESALE_SERIAL_IN_USE',
            'Đã có tin đang đăng cho máy có cùng serial',
          );
        throw error;
      }
      await this.history.record(
        {
          listingId: id,
          from: current.status,
          to: 'PUBLISHED',
          actorId: sellerId,
          reason: 'listing_published',
          expiry:
            inspected && report?.expiresAt
              ? { inspectionId: report.id, expiresAt: report.expiresAt.toISOString() }
              : undefined,
        },
        tx,
      );
      return updated;
    });
    return this.response(row);
  }

  // §5, §6.2: tin cũ của cùng máy đã hết hạn phiếu thì không được giữ chỗ serial. Ẩn ngay tại đây để tin
  // mới đăng được dù job hết hạn chưa chạy. Tin hết hạn không thể tự đăng nên khóa thêm nó không tạo vòng chờ.
  private async releaseExpiredSerial({ category, serialKey }: ListingRow, tx: DbClient) {
    if (!serialKey) return;
    const now = new Date();
    for (const { id, currentInspectionId } of await this.resale.findExpiredPublished(
      { category, serialKey },
      now,
      tx,
    )) {
      if (currentInspectionId) await this.expiry.expire(id, currentInspectionId, tx);
    }
  }

  async hide(sellerId: string, id: string, { reason }: HideResaleListingInput) {
    const row = await this.prisma.$transaction(async (tx) => {
      await this.access.assertAllowed(sellerId, tx);
      // §5, §6.7: khóa tin trước khi ẩn; giữ phiếu để người bán có thể đăng lại.
      const current = await this.lockOwnedListing(id, sellerId, tx);
      assertEditable(current);
      assertListingTransition(current.status, 'HIDDEN');
      const updated = await this.resale.updateListing(
        id,
        { status: 'HIDDEN', hiddenReason: reason },
        tx,
      );
      await this.offers.closeForListing(id, tx);
      await this.history.record(
        {
          listingId: id,
          from: current.status,
          to: 'HIDDEN',
          actorId: sellerId,
          reason: 'listing_hidden',
        },
        tx,
      );
      return updated;
    });
    return this.response(row);
  }

  private async response(row: ListingRow): Promise<ResaleListing> {
    const inspection = row.currentInspection;
    return toListing(
      row,
      inspection?.issuedAt ? await this.labelsFor(inspection.checklistTemplateId) : new Map(),
    );
  }

  private async labelsFor(id: string) {
    const template = await this.catalog.getChecklistTemplate(id);
    return new Map(template.items.map(({ code, label }) => [code, label] as const));
  }
}

function assertEditable(row: ListingRow) {
  if (row.soldAt || (row.heldUntil && row.heldUntil > new Date())) throw invalidEdit();
}
