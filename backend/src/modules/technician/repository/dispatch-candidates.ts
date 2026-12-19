import type { ServiceDomain } from '@homecare/shared';
import type { DbClient } from '../../../common/prisma/prisma.service';
import { Prisma } from '../../../generated/prisma/client';
import { matchesArea } from '../service/technician-directory.service';

export async function dispatchCandidates(tx: DbClient, domain: ServiceDomain, area: string) {
  const profiles = await tx.technicianProfile.findMany({
    where: {
      isOnline: true,
      dispatchSuspended: false,
      skills: { has: domain },
      user: { status: 'ACTIVE', role: 'TECHNICIAN' },
    },
    select: {
      user: { select: { fullName: true } },
      userId: true,
      serviceAreas: true,
      rating: true,
      experienceYears: true,
    },
  });
  const eligible = profiles.filter((p) => matchesArea(area, p.serviceAreas));
  if (!eligible.length) return [];
  // Pick the latest sample BEFORE checking its flag. Never resurrect an older good ping.
  const locations = await tx.$queryRaw<
    { id: string; lat: number; lng: number; flagged: boolean }[]
  >`
SELECT DISTINCT ON (technician_id) technician_id AS id,lat,lng,flagged FROM location_pings
WHERE technician_id IN (${Prisma.join(eligible.map((p) => Prisma.sql`${p.userId}::uuid`))})
ORDER BY technician_id,recorded_at DESC,id DESC`;
  const latest = new Map(locations.map((l) => [l.id, l]));
  return eligible.map(({ user, userId, rating, experienceYears }) => {
    const ping = latest.get(userId);
    return {
      name: user.fullName,
      userId,
      rating,
      experienceYears,
      location: ping && !ping.flagged ? ping : null,
    };
  });
}

export async function lockDispatchProfile(tx: DbClient, id: string) {
  await tx.$queryRaw`SELECT user_id FROM technician_profiles WHERE user_id = ${id}::uuid FOR NO KEY UPDATE`;
}
