/** Nhận diện lỗi ràng buộc của Prisma ở một chỗ, để service đổi sang lỗi nghiệp vụ mà không phải nhớ mã lỗi. */
import { Prisma } from '../../generated/prisma/client';

const hasCode = (error: unknown, code: string) =>
  error instanceof Prisma.PrismaClientKnownRequestError && error.code === code;

/** Vi phạm khóa duy nhất: hai yêu cầu cùng tạo một thứ. */
export const isUniqueViolation = (error: unknown) => hasCode(error, 'P2002');
/** Dòng cần sửa hoặc xóa không còn. */
export const isMissingRow = (error: unknown) => hasCode(error, 'P2025');
