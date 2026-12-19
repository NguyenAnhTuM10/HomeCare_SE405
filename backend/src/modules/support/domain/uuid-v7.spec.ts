// Unit test cho UUID v7 dùng đặt tên ảnh khiếu nại (HC-63).
import { uuidV7 } from './uuid-v7';

describe('uuidV7', () => {
  it('has version 7, RFC variant and the timestamp in the first 48 bits', () => {
    const id = uuidV7(0x0123456789ab);
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(id.replace(/-/g, '').slice(0, 12)).toBe('0123456789ab');
  });

  it('is unique across calls', () => {
    expect(uuidV7()).not.toBe(uuidV7());
  });
});
