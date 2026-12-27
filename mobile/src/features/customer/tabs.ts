/**
 * Năm tab của khách và luật "màn con nào vẫn hiện thanh dưới".
 * Màn để xem (gian hàng, danh sách đơn, ví, trang cá nhân…) giữ thanh, nên đi sâu mấy lớp vẫn thoát ra bằng một lần bấm.
 * Màn có việc riêng ở đáy (giỏ hàng, chi tiết món, chat, form nhập) thì ẩn: thêm thanh sẽ chật và dễ bấm nhầm.
 */
export type CustomerTab = 'home' | 'schedule' | 'community' | 'market' | 'profile';

export const customerTabTitles: Record<CustomerTab, string> = {
  home: 'Trang chủ',
  schedule: 'Lịch',
  community: 'Cộng đồng',
  market: 'Chợ',
  profile: 'Tài khoản',
};

const browseScreens: [RegExp, CustomerTab][] = [
  [/^\/customer\/market\/(shop\/[^/]+|orders|selling|selling\/products|selling\/sales)$/, 'market'],
  [/^\/customer\/resale\/(mine|chats)$/, 'market'],
  [/^\/customer\/community\/(u\/[^/]+|people|inbox|affiliate|affiliate-items)$/, 'community'],
  [/^\/customer\/(community\/wallet|disputes|address-book)$/, 'profile'],
  [/^\/customer\/notifications$/, 'home'],
];

/** Tab sáng lên ở màn con này; `null` là màn không hiện thanh dưới (hoặc chính là màn tab, đã có thanh riêng). */
export function browseTab(pathname: string): CustomerTab | null {
  return browseScreens.find(([route]) => route.test(pathname))?.[1] ?? null;
}
