// Truy vấn cho công cụ trình bày: khu vực phục vụ và vị trí mới nhất của một thợ.
import type { DbClient } from '../../../common/prisma/prisma.service';
import { lockDispatchProfile } from './dispatch-candidates';

export async function placeTechnician(
  tx: DbClient,
  technicianId: string,
  { lat, lng, district }: { lat: number; lng: number; district: string },
) {
  // Cùng khóa với điều phối, để không vừa đổi khu vực vừa chọn thợ.
  await lockDispatchProfile(tx, technicianId);
  const { serviceAreas } = await tx.technicianProfile.findUniqueOrThrow({
    where: { userId: technicianId },
    select: { serviceAreas: true },
  });
  if (!serviceAreas.includes(district))
    await tx.technicianProfile.update({
      where: { userId: technicianId },
      data: { serviceAreas: { push: district } },
    });
  await tx.locationPing.create({ data: { technicianId, lat, lng, recordedAt: new Date() } });
}
