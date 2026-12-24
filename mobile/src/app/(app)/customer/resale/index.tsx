/**
 * Đường dẫn đồ cũ cũ (Tổng quan, liên kết đã lưu): nay là tab Chợ lọc "Đồ cũ".
 */
import { useEffect } from 'react';
import { openTab } from '@/lib/navigation';

export default function ResaleRoute() {
  useEffect(() => openTab({ pathname: '/customer/market', params: { condition: 'USED' } }), []);
  return null;
}
