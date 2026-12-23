// §7: các luồng của KTV dùng cùng lỗi khi lịch thiếu hoặc không thuộc phân công.
import { AppException } from '../../../common/http/app.exception';
import type { DbClient } from '../../../common/prisma/prisma.service';
import type { BookingQueryService } from '../../booking';

export const missingInspection = () => AppException.notFound('Không tìm thấy lượt kiểm định');

export async function getAssignedInspectionBooking(
  query: BookingQueryService,
  bookingId: string,
  technicianId: string,
  tx: DbClient,
  lock: boolean,
) {
  const booking = await query
    .getWorkflowContext(bookingId, tx, { lock })
    .catch((error: unknown) => {
      if (error instanceof AppException && error.code === 'NOT_FOUND') throw missingInspection();
      throw error;
    });
  if (booking.technicianId !== technicianId || booking.serviceDomain !== 'INSPECTION')
    throw missingInspection();
  return booking;
}
