/**
 * Người đang dùng có phải người làm nội dung không (trên 50 người theo dõi). Khách thường không thấy gì về giới thiệu
 * và hoa hồng khi mua sắm hay lướt bài. Chưa tải xong thì coi như chưa phải, để không nháy hiện rồi mất.
 */
import { getMe } from './social-api';
import { useLoad } from '@/lib/query';

export const useIsCreator = () =>
  useLoad('me', getMe, { freshMs: 60_000 }).data?.isCreator ?? false;
