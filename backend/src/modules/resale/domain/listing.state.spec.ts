// Unit test (domain resale): đi qua mọi cặp trạng thái tin, khớp bảng docs/specs/resale.md mục 5.
import { RESALE_LISTING_STATUSES } from '@homecare/shared';
import { assertListingTransition } from './listing.state';

// Chép tay từ bảng của spec; dòng "— -> DRAFT" là tạo mới nên không phải một cặp chuyển.
const allowed = new Set([
  'DRAFT:INSPECTING',
  'READY:INSPECTING',
  'BLOCKED:INSPECTING',
  'HIDDEN:INSPECTING',
  'INSPECTING:DRAFT',
  'INSPECTING:READY',
  'INSPECTING:BLOCKED',
  'READY:DRAFT',
  'BLOCKED:DRAFT',
  'HIDDEN:DRAFT',
  'READY:PUBLISHED',
  'HIDDEN:PUBLISHED',
  'PUBLISHED:HIDDEN',
]);
const pairs = RESALE_LISTING_STATUSES.flatMap((from) =>
  RESALE_LISTING_STATUSES.map((to) => [from, to] as const),
);

describe('assertListingTransition', () => {
  it('phủ đủ sáu trạng thái', () => {
    expect([...RESALE_LISTING_STATUSES].sort()).toEqual(
      ['BLOCKED', 'DRAFT', 'HIDDEN', 'INSPECTING', 'PUBLISHED', 'READY'].sort(),
    );
    expect(pairs).toHaveLength(36);
  });

  it.each(pairs)('%s -> %s', (from, to) => {
    const run = () => assertListingTransition(from, to);
    if (allowed.has(`${from}:${to}`)) expect(run).not.toThrow();
    else expect(run).toThrow(expect.objectContaining({ code: 'RESALE_INVALID_TRANSITION' }));
  });
});
