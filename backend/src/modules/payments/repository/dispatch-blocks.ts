import type { DbClient } from '../../../common/prisma/prisma.service';
// The outbox projection in technician may still be behind the ledger.
export async function dispatchBlocks(tx: DbClient, ids: string[]) {
  const rows = await tx.technicianDispatchLimit.findMany({
    where: { technicianId: { in: ids }, suspended: true },
    select: { technicianId: true },
  });
  return new Set(rows.map((row) => row.technicianId));
}
