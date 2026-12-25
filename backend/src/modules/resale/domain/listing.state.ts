/**
 * Layer domain (module resale): bảng chuyển trạng thái tin đăng, docs/specs/resale.md mục 5.
 * Service gọi trước khi đổi `status`; điều kiện kèm theo (phiếu, giá, số điện thoại) do service kiểm.
 */
import type { ResaleListingStatus } from '@homecare/shared';
import { AppException } from '../../../common/http/app.exception';

// Trạng thái hiện tại -> các trạng thái được chuyển tới. Không có trong bảng là bị từ chối.
const TRANSITIONS: Record<ResaleListingStatus, readonly ResaleListingStatus[]> = {
  DRAFT: ['INSPECTING'],
  INSPECTING: ['DRAFT', 'READY', 'BLOCKED'],
  // Về DRAFT khi người bán sửa loại, hãng, model hoặc ảnh: phiếu bị vô hiệu.
  READY: ['INSPECTING', 'DRAFT', 'PUBLISHED'],
  BLOCKED: ['INSPECTING', 'DRAFT'],
  PUBLISHED: ['HIDDEN'],
  HIDDEN: ['INSPECTING', 'DRAFT', 'PUBLISHED'],
};

export function assertListingTransition(
  from: ResaleListingStatus,
  to: ResaleListingStatus,
  selfDeclared = false,
): void {
  if (selfDeclared && from === 'DRAFT' && to === 'PUBLISHED') return;
  if (!TRANSITIONS[from].includes(to))
    throw AppException.conflict(
      'RESALE_INVALID_TRANSITION',
      'Không thể thực hiện thao tác này với trạng thái hiện tại của tin',
    );
}
