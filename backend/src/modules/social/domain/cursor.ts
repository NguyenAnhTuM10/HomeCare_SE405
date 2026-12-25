/** Con trỏ phân trang của mạng xã hội là id của dòng cuối trang trước. */
import { z } from 'zod';
import { AppException } from '../../../common/http/app.exception';

export function cursorId(cursor?: string): string | undefined {
  if (cursor && !z.uuid().safeParse(cursor).success)
    throw new AppException('VALIDATION_FAILED', 'Con trỏ phân trang không hợp lệ', 400);
  return cursor || undefined;
}

/** Service đọc dư một dòng để biết còn trang sau hay không. */
export function pageOf<T>(rows: T[], limit: number, idOf: (row: T) => string) {
  const page = rows.slice(0, limit);
  return { page, nextCursor: rows.length > limit ? idOf(page[page.length - 1]) : null };
}
