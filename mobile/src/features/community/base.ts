/**
 * Khách và KTV dùng chung màn Cộng đồng nhưng nằm ở hai nhánh route khác nhau (mỗi vai trò bị chặn khỏi
 * nhánh của vai trò kia), nên mọi màn nhận `base` và dựng đường dẫn từ đó.
 */
export type CommunityBase = '/customer/community' | '/technician/community';
