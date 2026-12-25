/** Con trỏ của chợ chung: nhớ cách sắp xếp, giá trị và món cuối, để hai nguồn hàng cùng đọc tiếp từ một chỗ. */
import { itemRefSchema, type MarketQuery } from '@homecare/shared';
import { AppException } from '../../../common/http/app.exception';
import type { MarketKey } from '../../../common/market/market-page';

export function encodeCursor({ ref, value }: MarketKey, sort: MarketQuery['sort']) {
  return Buffer.from(JSON.stringify([sort, value, ref.kind, ref.id])).toString('base64url');
}

export function decodeCursor(token: string, sort: MarketQuery['sort']): MarketKey {
  try {
    if (!/^[A-Za-z0-9_-]+$/.test(token)) throw new Error();
    const data = JSON.parse(Buffer.from(token, 'base64url').toString());
    if (!Array.isArray(data) || data.length !== 4) throw new Error();
    const [encodedSort, value, kind, id] = data;
    const max = sort === 'NEWEST' ? 8.64e15 : sort === 'COMMISSION_DESC' ? 20 : 100_000_000;
    if (encodedSort !== sort || !Number.isSafeInteger(value) || value < 0 || value > max)
      throw new Error();
    return { value, ref: itemRefSchema.parse({ kind, id }) };
  } catch {
    throw new AppException('VALIDATION_FAILED', 'Con trỏ phân trang không hợp lệ', 400);
  }
}
