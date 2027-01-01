/**
 * Các cổng đơn hàng cần từ module khác, gom một chỗ để service trong `orders` và test cùng trỏ tới một token.
 * Chợ dựng thẻ, `resale` khóa tin đồ cũ, `shop` giữ tồn, `social` cho biết ai giới thiệu.
 */
export { MarketInterestService, MarketItemService, type OwnedCard } from '../market';
export { ResaleSaleService } from '../resale';
export { ShopStatsService, ShopStockService, type SaleLine } from '../shop';
export { ReferralService } from '../social';
