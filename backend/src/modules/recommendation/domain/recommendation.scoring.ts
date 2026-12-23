import type {
  RecommendationItem,
  RecommendationReason,
  RecommendationReasonCode,
  RecommendationService,
  ServiceDomain,
} from '@homecare/shared';

/**
 * HC-43: bộ chấm điểm thuần luật, không phụ thuộc DB/HTTP. Mỗi luật cộng điểm và kèm một câu
 * giải thích; nhờ vậy màn "Gợi ý cho bạn" luôn trả lời được "vì sao gợi ý này".
 */
export interface ScoringDevice {
  id: string;
  name: string;
  type: string;
  health: number;
  domain: ServiceDomain;
  serviceCode: string | null;
  cycleDays: number;
  daysSinceService: number;
  overdueDays: number;
  nextServiceAt: Date;
}

export interface ScoringReminder {
  id: string;
  deviceId: string | null;
  deviceName: string | null;
  title: string;
  domain: ServiceDomain;
  dueDate: Date;
  daysUntilDue: number;
  isOverdue: boolean;
}

export interface ScoringHistory {
  serviceId: string;
  count: number;
  lastAt: Date;
}

export interface ScoringArea {
  serviceId: string;
  count: number;
}

export interface ScoringWeather {
  temperatureC: number;
  precipitationMm: number;
}

export interface ScoringInput {
  services: RecommendationService[];
  devices: ScoringDevice[];
  reminders: ScoringReminder[];
  history: ScoringHistory[];
  area: ScoringArea[];
  weather: ScoringWeather | null;
  /** Số KTV đang nhận việc trong quận, theo nhóm dịch vụ. */
  nearbyTechnicians: Partial<Record<ServiceDomain, number>>;
  /** null khi khách không cho vị trí. */
  district: string | null;
  now?: Date;
}

interface Candidate {
  service: RecommendationService;
  score: number;
  reasons: RecommendationReason[];
  deviceId: string | null;
  deviceName: string | null;
  reminderId: string | null;
  dueDate: string | null;
}

export function scoreRecommendations(input: ScoringInput): RecommendationItem[] {
  const now = input.now ?? new Date();
  const services = input.services;
  const byId = new Map(services.map((service) => [service.id, service]));
  const byCode = new Map(services.map((service) => [service.code, service]));
  const candidates = new Map<string, Candidate>();

  const ensure = (service: RecommendationService | undefined): Candidate | null => {
    if (!service) return null;
    let candidate = candidates.get(service.id);
    if (!candidate) {
      candidate = {
        service,
        score: 0,
        reasons: [],
        deviceId: null,
        deviceName: null,
        reminderId: null,
        dueDate: null,
      };
      candidates.set(service.id, candidate);
    }
    return candidate;
  };

  const addReason = (candidate: Candidate, code: RecommendationReasonCode, text: string) => {
    if (candidate.reasons.some((reason) => reason.text === text)) return;
    candidate.reasons.push({ code, text });
  };

  const serviceForDomain = (domain: ServiceDomain) =>
    services.find((service) => service.domain === domain);

  const serviceForDevice = (device: ScoringDevice) =>
    (device.serviceCode ? byCode.get(device.serviceCode) : undefined) ??
    serviceForDomain(device.domain);

  // --- Thiết bị: sức khỏe thấp hoặc tới/quá hạn bảo trì ------------------------------------------------
  for (const device of input.devices) {
    const candidate = ensure(serviceForDevice(device));
    if (!candidate) continue;

    if (device.health < 50) {
      candidate.score += 35;
      addReason(
        candidate,
        'DEVICE_HEALTH_LOW',
        `${device.name} chỉ còn ${device.health}% sức khỏe, nên kiểm tra sớm.`,
      );
    } else if (device.health < 70) {
      candidate.score += 25;
      addReason(
        candidate,
        'DEVICE_HEALTH_LOW',
        `${device.name} đang ở mức ${device.health}% sức khỏe, cần bảo trì.`,
      );
    } else if (device.health < 85) {
      candidate.score += 12;
      addReason(
        candidate,
        'DEVICE_HEALTH_LOW',
        `${device.name} còn ${device.health}% sức khỏe, nên theo dõi.`,
      );
    }

    if (device.overdueDays > 0) {
      candidate.score += 20;
      addReason(
        candidate,
        'DEVICE_DUE',
        `${device.name} đã quá hạn bảo trì ${device.overdueDays} ngày (chu kỳ ${device.cycleDays} ngày).`,
      );
    } else if (device.daysSinceService >= device.cycleDays * 0.8) {
      candidate.score += 10;
      addReason(
        candidate,
        'DEVICE_DUE',
        `${device.name} đã ${device.daysSinceService} ngày chưa bảo trì (chu kỳ ${device.cycleDays} ngày).`,
      );
    } else {
      const daysLeft = Math.ceil(
        (device.nextServiceAt.getTime() - now.getTime()) / (24 * 60 * 60 * 1000),
      );
      if (daysLeft >= 0 && daysLeft <= 14) {
        candidate.score += 8;
        addReason(
          candidate,
          'DEVICE_DUE',
          `${device.name} đến hạn bảo trì trong ${daysLeft} ngày.`,
        );
      }
    }

    if (candidate.deviceId === null && candidate.reasons.length > 0) {
      candidate.deviceId = device.id;
      candidate.deviceName = device.name;
    }
  }

  // --- Nhắc bảo trì còn mở: quá hạn hoặc đến hạn trong 7 ngày ------------------------------------------
  for (const reminder of input.reminders) {
    const device = reminder.deviceId
      ? input.devices.find((item) => item.id === reminder.deviceId)
      : undefined;
    const service =
      (device ? serviceForDevice(device) : undefined) ?? serviceForDomain(reminder.domain);
    const candidate = ensure(service);
    if (!candidate) continue;

    if (reminder.isOverdue) {
      candidate.score += 15;
      addReason(candidate, 'REMINDER_DUE', `Nhắc "${reminder.title}" đã quá hạn.`);
    } else if (reminder.daysUntilDue >= 0 && reminder.daysUntilDue <= 7) {
      candidate.score += 10;
      addReason(
        candidate,
        'REMINDER_DUE',
        `Nhắc "${reminder.title}" đến hạn trong ${reminder.daysUntilDue} ngày.`,
      );
    } else {
      continue;
    }

    if (candidate.reminderId === null) {
      candidate.reminderId = reminder.id;
      candidate.dueDate = reminder.dueDate.toISOString().slice(0, 10);
      candidate.deviceId ??= reminder.deviceId;
      candidate.deviceName ??= reminder.deviceName;
    }
  }

  // --- Lịch sử: dịch vụ khách đặt nhiều nhất trong 6 tháng --------------------------------------------
  const topHistory = [...input.history].sort((a, b) => b.count - a.count)[0];
  if (topHistory && topHistory.count > 0) {
    const candidate = ensure(byId.get(topHistory.serviceId));
    if (candidate) {
      candidate.score += Math.min(18, 6 + topHistory.count * 3);
      addReason(
        candidate,
        'HISTORY_FREQUENT',
        `Bạn đã đặt "${candidate.service.title}" ${topHistory.count} lần trong 6 tháng gần đây.`,
      );
    }
  }

  // --- Xu hướng khu vực: dịch vụ được đặt nhiều quanh ô lưới của khách --------------------------------
  const topArea = [...input.area].sort((a, b) => b.count - a.count)[0];
  if (topArea && topArea.count >= 3) {
    const candidate = ensure(byId.get(topArea.serviceId));
    if (candidate) {
      const areaLabel = input.district ?? 'Khu vực của bạn';
      candidate.score += Math.min(20, 8 + topArea.count);
      addReason(
        candidate,
        'AREA_TREND',
        `${areaLabel} có ${topArea.count} lượt đặt "${candidate.service.title}" trong 60 ngày.`,
      );
    }
  }

  // --- Thời tiết: nắng nóng -> máy lạnh; mưa -> kiểm tra nước -----------------------------------------
  if (input.weather) {
    if (input.weather.temperatureC >= 33) {
      const candidate = ensure(
        byCode.get('cleaning-aircon') ??
          services.find((service) => service.title.toLocaleLowerCase('vi').includes('máy lạnh')),
      );
      if (candidate) {
        candidate.score += 18;
        addReason(
          candidate,
          'WEATHER_HOT',
          `Trời nóng ${Math.round(input.weather.temperatureC)}°C — nên vệ sinh máy lạnh để máy chạy hiệu quả.`,
        );
      }
    }
    if (input.weather.precipitationMm >= 1) {
      const candidate = ensure(
        byCode.get('repair-water') ??
          services.find((service) => service.title.toLocaleLowerCase('vi').includes('nước')),
      );
      if (candidate) {
        candidate.score += 14;
        addReason(
          candidate,
          'WEATHER_RAIN',
          `Mưa ${input.weather.precipitationMm.toFixed(1)} mm — nên kiểm tra rò rỉ và thoát nước.`,
        );
      }
    }
  }

  // --- Thợ gần: chỉ khi khách cho vị trí và có KTV phục vụ khu vực -------------------------------------
  if (input.district) {
    for (const candidate of candidates.values()) {
      const count = input.nearbyTechnicians[candidate.service.domain] ?? 0;
      if (count === 0) continue;
      candidate.score += 6;
      addReason(
        candidate,
        'NEARBY_TECHNICIANS',
        `Có ${count} kỹ thuật viên phục vụ ${input.district}, có thể đến sớm.`,
      );
    }
  }

  // --- Fallback: khách mới/chưa có dữ liệu vẫn thấy gợi ý phổ biến -------------------------------------
  if (candidates.size === 0) {
    for (const [index, service] of services.slice(0, 3).entries()) {
      const candidate = ensure(service);
      if (!candidate) continue;
      candidate.score += 10 - index;
      addReason(candidate, 'POPULAR', 'Dịch vụ phổ biến được nhiều khách HomeCare lựa chọn.');
    }
  }

  return [...candidates.values()]
    .map((candidate) => ({
      service: candidate.service,
      score: Math.min(100, Math.max(0, Math.round(candidate.score))),
      reasons: candidate.reasons,
      deviceId: candidate.deviceId,
      deviceName: candidate.deviceName,
      reminderId: candidate.reminderId,
      dueDate: candidate.dueDate,
    }))
    .sort((a, b) => b.score - a.score || a.service.title.localeCompare(b.service.title, 'vi'));
}
