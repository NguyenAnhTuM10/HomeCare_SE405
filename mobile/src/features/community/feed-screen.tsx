/** Khung đợt 1: phần C viết nội dung màn "Cộng đồng". */
import { ScreenPlaceholder } from '@/components/ScreenPlaceholder';
import type { CommunityBase } from './base';

export function CommunityFeed({ base }: { base: CommunityBase }) {
  return <ScreenPlaceholder eyebrow={base} title="Cộng đồng" description="Đang xây dựng." />;
}
