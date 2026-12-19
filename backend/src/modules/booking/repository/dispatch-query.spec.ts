import type { DbClient } from '../../../common/prisma/prisma.service';
import { familiarTechnician } from './dispatch-query';

it('ignores a preference without a completed booking for the authenticated customer', async () => {
  const findFirst = jest.fn().mockResolvedValue(null);
  const tx = { booking: { findFirst } } as unknown as DbClient;
  expect(await familiarTechnician(tx, 'customer')).toBeNull();
  expect(findFirst).not.toHaveBeenCalled();
  expect(await familiarTechnician(tx, 'customer', 'tech')).toBeNull();
  expect(findFirst).toHaveBeenCalledWith({
    where: { customerId: 'customer', technicianId: 'tech', status: 'COMPLETED' },
    select: { technicianId: true },
  });
});
