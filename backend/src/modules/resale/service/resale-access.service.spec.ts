// Test tầng service cho chat và trả giá (§6.7–6.9).
// Hai bên có thể thao tác cùng lúc nên phải lấy khóa theo cùng một thứ tự.
import type { DbClient } from '../../../common/prisma/prisma.service';
import type { UserDirectoryService } from '../../identity';
import type { ResaleModerationRepository } from '../repository/resale-moderation.repository';
import { ResaleAccessService } from './resale-access.service';

describe('ResaleAccessService.lockAndAssertAllowed', () => {
  const first = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const last = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const tx = {} as DbClient;

  function setup(blocked = false, locked = false) {
    const lockUser = jest.fn().mockResolvedValue(undefined);
    const activeBlock = jest.fn().mockResolvedValue(blocked ? { userId: last } : null);
    const isAccountLocked = jest.fn().mockResolvedValue(locked);
    const service = new ResaleAccessService(
      { lockUser, activeBlock } as unknown as ResaleModerationRepository,
      { isAccountLocked } as unknown as UserDirectoryService,
    );
    return { service, lockUser, activeBlock, isAccountLocked };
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

// §6.7: tài khoản bị khóa giữa chừng (sau khi guard đã cho qua) thì không được ghi gì nữa.
describe('ResaleAccessService với tài khoản LOCKED', () => {
  const actor = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const other = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const tx = {} as DbClient;
  const LOCKED = {
    status: 403,
    code: 'AUTH_ACCOUNT_LOCKED',
    message: 'Tài khoản đã bị khóa. Vui lòng liên hệ hỗ trợ',
  };

  function setup(locked: boolean, blocked = false) {
    const lockUser = jest.fn().mockResolvedValue(undefined);
    const activeBlock = jest.fn().mockResolvedValue(blocked ? { userId: actor } : null);
    const isAccountLocked = jest.fn().mockResolvedValue(locked);
    const service = new ResaleAccessService(
      { lockUser, activeBlock } as unknown as ResaleModerationRepository,
      { isAccountLocked } as unknown as UserDirectoryService,
    );
    return { service, lockUser, activeBlock, isAccountLocked };
  }

  it('§6.7 assertAllowed xin khóa người dùng rồi mới đọc trạng thái, ném 403', async () => {
    const { service, lockUser, isAccountLocked } = setup(true);
    await expect(service.assertAllowed(actor, tx)).rejects.toMatchObject(LOCKED);
    expect(isAccountLocked).toHaveBeenCalledWith(actor, tx);
    expect(lockUser.mock.invocationCallOrder[0]).toBeLessThan(
      isAccountLocked.mock.invocationCallOrder[0],
    );
  });

  it('§6.7 lockAndAssertAllowed chỉ xét người thao tác, sau khi khóa đủ hai người', async () => {
    const { service, lockUser, isAccountLocked } = setup(true);
    await expect(service.lockAndAssertAllowed(actor, [other], tx)).rejects.toMatchObject(LOCKED);
    expect(isAccountLocked.mock.calls).toEqual([[actor, tx]]);
    expect(lockUser).toHaveBeenCalledTimes(2);
    expect(lockUser.mock.invocationCallOrder[1]).toBeLessThan(
      isAccountLocked.mock.invocationCallOrder[0],
    );
  });

  it('§6.7 vừa khóa tài khoản vừa khóa mục đồ cũ thì báo tài khoản bị khóa trước', async () => {
    const { service } = setup(true, true);
    await expect(service.lockAndAssertAllowed(actor, [], tx)).rejects.toMatchObject(LOCKED);
  });

  it('§6.7 assertAccountActive chỉ kiểm, không xin khóa', async () => {
    const locked = setup(true);
    await expect(locked.service.assertAccountActive(actor, tx)).rejects.toMatchObject(LOCKED);
    expect(locked.isAccountLocked).toHaveBeenCalledWith(actor, tx);
    expect(locked.lockUser).not.toHaveBeenCalled();

    const active = setup(false, true);
    await expect(active.service.assertAccountActive(actor, tx)).resolves.toBeUndefined();
    expect(active.lockUser).not.toHaveBeenCalled();
  });

  it('§6.7 tài khoản LOCKED thì chưa đọc tới khóa mục đồ cũ', async () => {
    const { service, activeBlock } = setup(true, true);
    await expect(service.assertAllowed(actor, tx)).rejects.toMatchObject(LOCKED);
    await expect(service.lockAndAssertAllowed(actor, [other], tx)).rejects.toMatchObject(LOCKED);
    expect(activeBlock).not.toHaveBeenCalled();
  });
});
