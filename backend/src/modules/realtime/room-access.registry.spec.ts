import { RoomAccessRegistry } from './room-access.registry';

const user = { id: 'user-1', role: 'CUSTOMER' as const };

describe('RoomAccessRegistry', () => {
  it('denies when no checker is registered', async () => {
    const registry = new RoomAccessRegistry();

    await expect(registry.canJoin('booking', user, 'b1')).resolves.toBe(false);
    await expect(registry.canJoin('ticket', user, 't1')).resolves.toBe(false);
  });

  it('asks the checker of that room kind only', async () => {
    const registry = new RoomAccessRegistry();
    const checker = jest.fn().mockResolvedValue(true);
    registry.register('booking', checker);

    await expect(registry.canJoin('booking', user, 'b1')).resolves.toBe(true);
    await expect(registry.canJoin('ticket', user, 'b1')).resolves.toBe(false);
    expect(checker).toHaveBeenCalledTimes(1);
    expect(checker).toHaveBeenCalledWith(user, 'b1');
  });
});
