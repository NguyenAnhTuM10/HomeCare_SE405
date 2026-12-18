import type { DbClient } from '../../../common/prisma/prisma.service';

// Serialize reviews for different bookings before computing the mean (READ COMMITTED).
export async function lockTechnicianRating(tx: DbClient, id: string) {
  await tx.$queryRaw`SELECT 1 FROM technician_profiles WHERE user_id = ${id}::uuid FOR UPDATE`;
}
export async function setTechnicianRating(tx: DbClient, userId: string, rating: number) {
  await tx.technicianProfile.update({ where: { userId }, data: { rating } });
}
