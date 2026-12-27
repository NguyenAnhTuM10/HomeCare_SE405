/**
 * "Trình bày tại đây": hai điện thoại đứng cạnh nhau thì khách và thợ cũng ở cạnh nhau trong hệ thống.
 * - Máy khách: địa chỉ mặc định và các đơn mẫu của chính khách dời về chỗ đang đứng.
 * - Máy thợ: thợ phục vụ quận đó, bật nhận việc, và vị trí mới nhất là chỗ đang đứng nên điều phối xếp lên đầu.
 * Quận của hai bên cùng tính từ tọa độ bằng một hàm nên luôn khớp nhau. Chỉ đụng tới dữ liệu của người bấm; các luật
 * thật (nhận việc, xuất phát, tới trong 100 m) giữ nguyên.
 */
import { Injectable } from '@nestjs/common';
import type { DemoPlaceInput, DemoPlaceResult } from '@homecare/shared';
import { BookingDemoService } from '../booking';
import type { AuthenticatedUser } from '../identity';
import { nearestDistrict, ProfileService, ReverseAddressService } from '../profile';
import { TechnicianDemoService } from '../technician';

export const DEMO_ADDRESS_LABEL = 'Chỗ trình bày';

@Injectable()
export class DemoPlaceService {
  constructor(
    private readonly profiles: ProfileService,
    private readonly maps: ReverseAddressService,
    private readonly bookings: BookingDemoService,
    private readonly technicians: TechnicianDemoService,
  ) {}

  async set(user: AuthenticatedUser, point: DemoPlaceInput): Promise<DemoPlaceResult> {
    const district = nearestDistrict(point.lat, point.lng);
    if (user.role === 'TECHNICIAN') {
      await this.technicians.standBy(user.id, { ...point, district });
      return { district, place: district, movedBookings: 0 };
    }
    // Không tra được tên đường thì vẫn dùng được: điều phối chỉ cần quận và tọa độ.
    const { line1, ward } = await this.maps.lookup(point);
    const input = {
      ...point,
      label: DEMO_ADDRESS_LABEL,
      line1: line1 && line1.length >= 5 ? line1 : 'Điểm trình bày',
      ward: ward ?? undefined,
      district,
      city: 'TP.HCM',
    };
    const old = (await this.profiles.listAddresses(user.id)).find(
      ({ label }) => label === DEMO_ADDRESS_LABEL,
    );
    const address = old
      ? await this.profiles.updateAddress(user, old.id, input)
      : await this.profiles.createAddress(user, input);
    if (!address.isDefault) await this.profiles.setDefaultAddress(user, address.id);
    const movedBookings = await this.bookings.moveHere(user, address);
    const place = [address.line1, address.ward, district].filter(Boolean).join(', ');
    return { district, place, movedBookings };
  }
}
