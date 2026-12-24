/**
 * Unit test luật Cộng đồng (spec §2–3): tên, che số, khóa ảnh và con trỏ.
 * Các ca chạy thuần, không cần kho ảnh hoặc DB.
 */
import {
  authorLabel,
  decodeCursor,
  encodeCursor,
  maskCommunityText,
  ownsCommunityPhoto,
} from './community-policy';

describe('community policy', () => {
  it('hiện tên cuối và chữ đầu họ của khách, giữ tên KTV và tên một từ', () => {
    expect(authorLabel('  Nguyễn   Văn Khang  ', false)).toBe('Khang N.');
    expect(authorLabel('Khang', false)).toBe('Khang');
    expect(authorLabel('Nguyễn Văn Khang', true)).toBe('Nguyễn Văn Khang');
  });

  it('che số tách khoảng trắng trước khi dựng tên và giữ giờ làm việc', () => {
    expect(maskCommunityText('Gọi ０９１２ 345 678 từ 08:30 - 17:30')).toBe(
      'Gọi [đã che số điện thoại] từ 08:30 - 17:30',
    );
    expect(authorLabel('Nguyễn 0912 345 678 Khang', false)).toBe('Khang N.');
    expect(authorLabel('Khang 0912 345 678', true)).not.toContain('0912');
    expect(authorLabel('Nguyễn Lan lan@example.com', false)).toBe('Lan N.');
    expect(authorLabel('lan@example.com', true)).toBe('Thành viên HomeCare');
  });

  it('chỉ nhận khóa JPEG v4 đúng chủ và đúng đường dẫn', () => {
    const id = '3efcbfd7-3984-43bd-b2b4-a42136452877';
    expect(ownsCommunityPhoto('u', `community/u/${id}.jpg`)).toBe(true);
    expect(ownsCommunityPhoto('v', `community/u/${id}.jpg`)).toBe(false);
    expect(ownsCommunityPhoto('u', `community/u/x/${id}.jpg`)).toBe(false);
    expect(ownsCommunityPhoto('u', 'community/u/3efcbfd7-3984-73bd-b2b4-a42136452877.jpg')).toBe(
      false,
    );
  });

  it('khôi phục cả thời gian và id, từ chối mã không chuẩn', () => {
    const position = {
      createdAt: new Date('2026-12-24T06:00:00.123Z'),
      id: '3efcbfd7-3984-43bd-b2b4-a42136452877',
    };
    const cursor = encodeCursor(position);
    expect(decodeCursor(cursor)).toEqual(position);
    expect(decodeCursor(cursor + '=')).toBeNull();
    expect(decodeCursor('e30')).toBeNull();
  });
});
