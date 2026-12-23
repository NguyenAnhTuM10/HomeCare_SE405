// Test tầng service cho chat và trả giá (§6.7–6.9).
// Hai bên có thể thao tác cùng lúc nên phải lấy khóa theo cùng một thứ tự.
import type { DbClient } from '../../../common/prisma/prisma.service';
import type { ResaleModerationRepository } from '../repository/resale-moderation.repository';
import { ResaleAccessService } from './resale-access.service';

describe('ResaleAccessService.lockAndAssertAllowed', () => {
  const first = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const last = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const tx = {} as DbClient;

  function setup(blocked = false) {
    const lockUser = jest.fn().mockResolvedValue(undefined);
    const activeBlock = jest.fn().mockResolvedValue(blocked ? { userId: last } : null);
    const service = new ResaleAccessService({
      lockUser,
      activeBlock,
    } as unknown as ResaleModerationRepository);
    return { service, lockUser, activeBlock };
  }

  it.each([
    { actor: last, participants: [first] },
    { actor: first, participants: [last, first.toUpperCase(), last.toUpperCase(), first] },
    { actor: last.toUpperCase(), participants: [last, first.toUpperCase(), first] },
  ])(
    'locks each distinct user once in ascending order for $actor',
    async ({ actor, participants }) => {
      const { service, lockUser, activeBlock } = setup();
      await service.lockAndAssertAllowed(actor, participants, tx);
      expect(lockUser.mock.calls).toEqual([
        [first, tx],
        [last, tx],
      ]);
      // Cột user_id là UUID nên DB không phân biệt hoa thường; chỉ cần kiểm đúng người thao tác, một lần.
      expect(activeBlock.mock.calls.map(([id]: [string]) => id.toLowerCase())).toEqual([
        actor.toLowerCase(),
      ]);
      expect(lockUser.mock.invocationCallOrder[1]).toBeLessThan(
        activeBlock.mock.invocationCallOrder[0],
      );
    },
  );

  // Người thao tác bị khóa phải nhận lỗi riêng, kể cả khi không có tên trong danh sách.
  it('rejects a blocked actor with 403 after locking both users', async () => {
    const { service, lockUser, activeBlock } = setup(true);
    await expect(service.lockAndAssertAllowed(last, [first], tx)).rejects.toMatchObject({
      status: 403,
      code: 'RESALE_BLOCKED_USER',
    });
    expect(lockUser.mock.calls).toEqual([
      [first, tx],
      [last, tx],
    ]);
    expect(activeBlock.mock.calls).toEqual([[last, tx]]);
  });
});
