/**
 * Layer service: đọc tin đang hiện và kiểm hạn mức lấy số theo spec §5, §6.5, §7.
 * Controller truyền id khách từ JWT; identity được gọi ngoài giao dịch.
 * Spring: @Service. Đường đi: ResaleMarketController → đây → ResaleRepository → mapper; hạn mức xem số nằm ở Redis.
 */
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import {
  RESALE_PHONE_DAILY_LIMIT,
  type ResaleMarketDetail,
  type ResaleMarketPage,
  type ResaleMarketQuery,
  type ResalePhone,
} from '@homecare/shared';
import type Redis from 'ioredis';
import { AppException } from '../../../common/http/app.exception';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { REDIS } from '../../../infra/redis/redis.module';
import { CatalogService } from '../../catalog';
import { IdentityAccountService } from '../../identity';
import { PeopleDirectoryService } from '../../people';
import { decodeMarketCursor, encodeMarketCursor } from '../domain/market-cursor';
import { toMarketCard, toMarketDetail } from '../mapper/resale-market.mapper';
import { ResaleRepository } from '../repository/resale.repository';
import { ResaleAccessService } from './resale-access.service';

const DAY_MS = 86_400_000;
const VIETNAM_OFFSET_MS = 7 * 3_600_000;

// §6.5: Redis kiểm thành viên và đếm rồi ghi trong cùng một lệnh, kể cả nhiều replica.
const TAKE_PHONE_SLOT = `
  if redis.call('SISMEMBER', KEYS[1], ARGV[1]) == 1 then return 1 end
  if redis.call('SCARD', KEYS[1]) >= tonumber(ARGV[2]) then return 0 end
  redis.call('SADD', KEYS[1], ARGV[1])
  redis.call('PEXPIREAT', KEYS[1], ARGV[3])
  return 1
`;

@Injectable()
export class ResaleMarketService {
  constructor(
    private readonly resale: ResaleRepository,
    private readonly accounts: IdentityAccountService,
    private readonly catalog: CatalogService,
    @Inject(REDIS) private readonly redis: Redis,
    private readonly prisma: PrismaService,
    private readonly access: ResaleAccessService,
    private readonly people: PeopleDirectoryService,
  ) {}

  async list(buyerId: string, query: ResaleMarketQuery): Promise<ResaleMarketPage> {
    const cursor = query.cursor ? decodeMarketCursor(query.cursor) : null;
    if (query.cursor && !cursor)
      throw new AppException(
        'VALIDATION_FAILED',
        'Con trỏ phân trang không hợp lệ',
        HttpStatus.BAD_REQUEST,
      );

    const rows = await this.resale.listMarket(query, cursor, new Date());
    const items = rows.slice(0, query.limit).map((row) => toMarketCard(row, buyerId));
    const last = items[items.length - 1];
    return {
      items,
      nextCursor:
        rows.length > query.limit && last ? encodeMarketCursor(last.publishedAt, last.id) : null,
    };
  }

  async detail(buyerId: string, id: string): Promise<ResaleMarketDetail> {
    const row = await this.visibleListing(id);
    const [account, people, { items }] = await Promise.all([
      this.accounts.getAccount(row.sellerId),
      this.people.people([row.sellerId]),
      row.currentInspection
        ? this.catalog.getChecklistTemplate(row.currentInspection.checklistTemplateId)
        : { items: [] },
    ]);
    return toMarketDetail(
      row,
      buyerId,
      // Họ tên thật không ra ngoài: dùng tên ở trang cá nhân như mọi thẻ khác trên chợ.
      { ...account, fullName: people.get(row.sellerId)?.name ?? 'Người bán' },
      new Map(items.map(({ code, label }) => [code, label])),
    );
  }

  async phone(buyerId: string, id: string): Promise<ResalePhone> {
    // §6.6: chỉ đọc nên không cần giữ khóa trong lúc gọi Redis; lượt sau khi bị khóa sẽ bị từ chối.
    await this.prisma.$transaction((tx) => this.access.assertAllowed(buyerId, tx));
    const row = await this.visibleListing(id);
    if (row.sellerId === buyerId)
      throw AppException.conflict('RESALE_OWN_LISTING', 'Không thể lấy số từ tin của chính bạn');
    const { phone } = await this.accounts.getAccount(row.sellerId);
    if (!phone?.trim()) throw AppException.notFound('Không tìm thấy số điện thoại của người bán');

    const day = Math.floor((Date.now() + VIETNAM_OFFSET_MS) / DAY_MS);
    const tomorrow = (day + 1) * DAY_MS - VIETNAM_OFFSET_MS;
    let allowed: unknown;
    try {
      allowed = await this.redis.eval(
        TAKE_PHONE_SLOT,
        1,
        `resale:phone:${buyerId}:${day}`,
        row.id,
        RESALE_PHONE_DAILY_LIMIT,
        tomorrow,
      );
    } catch {
      throw new AppException(
        'DEPENDENCY_UNAVAILABLE',
        'Chưa thể lấy số điện thoại, vui lòng thử lại',
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }
    if (allowed !== 1)
      throw new AppException(
        'RATE_LIMITED',
        'Bạn đã đạt hạn mức xem số điện thoại hôm nay',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    return { phone };
  }

  private async visibleListing(id: string) {
    const row = await this.resale.findMarketListing(id, new Date());
    // §7: tin rời chợ nhận cùng 404 như mã tin chưa từng tồn tại.
    if (!row) throw AppException.notFound('Không tìm thấy tin đăng');
    return row;
  }
}
