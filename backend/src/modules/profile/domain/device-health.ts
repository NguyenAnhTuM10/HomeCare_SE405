import type { DeviceTone } from '@homecare/shared';

const DAY_MS = 24 * 60 * 60 * 1000;
/** Điểm tối thiểu để thiết bị cũ không bao giờ về 0 và luôn còn cảnh báo. */
const MIN_HEALTH = 20;
/** Mất tối đa 55 điểm sau một chu kỳ; đủ để đề xuất bảo trì trước khi hỏng. */
const CYCLE_PENALTY = 55;
const DEFAULT_CYCLE_DAYS = 180;

export interface DeviceHealthInput {
  /** Mốc bảo trì gần nhất; null nghĩa là chưa từng bảo trì. */
  lastServicedAt: Date | null;
  /** Mốc bắt đầu dùng, dùng khi chưa có lần bảo trì nào. */
  createdAt: Date;
  cycleDays: number;
  now: Date;
}

export interface DeviceHealth {
  score: number;
  tone: DeviceTone;
  status: string;
  lastServiceAt: Date | null;
  nextServiceAt: Date;
  daysSinceService: number;
  /** Số ngày đã vượt hạn bảo trì (0 nếu còn hạn). */
  overdueDays: number;
  cycleDays: number;
}

/**
 * ACC-5: sức khỏe thiết bị do server tính, không nhận từ client.
 * Công thức tuyến tính, giải thích được: mất 55 điểm trong một chu kỳ, sàn 20 điểm.
 * Chưa bảo trì lần nào thì tính từ ngày thêm thiết bị (createdAt).
 */
export function computeDeviceHealth(input: DeviceHealthInput): DeviceHealth {
  const cycleDays = normalizeCycleDays(input.cycleDays);
  const baseline = input.lastServicedAt ?? input.createdAt;
  const elapsedMs = Math.max(0, input.now.getTime() - baseline.getTime());
  const daysSinceService = Math.floor(elapsedMs / DAY_MS);
  const score = clamp(
    Math.round(100 - (daysSinceService / cycleDays) * CYCLE_PENALTY),
    MIN_HEALTH,
    100,
  );
  const nextServiceAt = new Date(baseline.getTime() + cycleDays * DAY_MS);
  const overdueDays = Math.max(
    0,
    Math.floor((input.now.getTime() - nextServiceAt.getTime()) / DAY_MS),
  );

  return {
    score,
    tone: toneForHealth(score),
    status: statusForHealth(score),
    lastServiceAt: input.lastServicedAt,
    nextServiceAt,
    daysSinceService,
    overdueDays,
    cycleDays,
  };
}

export function normalizeCycleDays(value: number | null | undefined): number {
  if (!value || !Number.isFinite(value) || value <= 0) return DEFAULT_CYCLE_DAYS;
  return Math.round(value);
}

export function toneForHealth(health: number): DeviceTone {
  if (health < 50) return 'rose';
  if (health < 70) return 'amber';
  if (health < 85) return 'sky';
  return 'emerald';
}

export function statusForHealth(health: number): string {
  if (health >= 85) return 'Hoạt động tốt';
  if (health >= 70) return 'Cần theo dõi';
  if (health >= 50) return 'Cần bảo trì';
  return 'Cần kiểm tra';
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
