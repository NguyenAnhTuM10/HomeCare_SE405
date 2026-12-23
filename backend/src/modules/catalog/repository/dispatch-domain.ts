import type { DbClient } from '../../../common/prisma/prisma.service';
export async function dispatchDomain(tx: DbClient, id: string) {
  return (await tx.service.findUniqueOrThrow({ where: { id }, select: { domain: true } })).domain;
}
