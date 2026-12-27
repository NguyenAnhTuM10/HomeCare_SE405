import { browseTab } from './tabs';

describe('thanh dưới ở màn con', () => {
  it.each([
    ['/customer/market/shop/01a2', 'market'],
    ['/customer/market/orders', 'market'],
    ['/customer/market/selling', 'market'],
    ['/customer/resale/mine', 'market'],
    ['/customer/community/u/abc', 'community'],
    ['/customer/community/wallet', 'profile'],
    ['/customer/notifications', 'home'],
  ])('%s vẫn hiện, sáng tab %s', (path, tab) => expect(browseTab(path)).toBe(tab));

  it.each([
    // Có nút mua, trả tiền, khung gõ hoặc form ở đáy.
    '/customer/market/cart',
    '/customer/market/item/new/01a2',
    '/customer/market/orders/01a2',
    '/customer/market/selling/product',
    '/customer/community/01a2',
    '/customer/community/chat/01a2',
    '/customer/resale/chat/01a2',
    '/customer/resale/new',
    // Màn tab đã có thanh của nó, không vẽ hai thanh.
    '/customer/market',
    '/customer/home',
  ])('%s không vẽ thêm thanh', (path) => expect(browseTab(path)).toBeNull());
});
