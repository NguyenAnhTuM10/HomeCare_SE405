/** Khung đợt 1: phần C viết nội dung màn "Đăng bài". */
import { ScreenPlaceholder } from '@/components/ScreenPlaceholder';
import type { CommunityBase } from './base';

export function CommunityCompose({ base }: { base: CommunityBase }) {
  return <ScreenPlaceholder eyebrow={base} title="Đăng bài" description="Đang xây dựng." />;
}
