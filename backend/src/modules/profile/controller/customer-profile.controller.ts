import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type {
  AddressInput,
  AddressSuggestion,
  AddressView,
  PaymentMethodView,
  ReverseAddressQuery,
} from '@homecare/shared';
import { CurrentUser, Roles } from '../../identity';
import type { AuthenticatedUser } from '../../identity';
import { AddressInputDto, ReverseAddressQueryDto } from '../dto/profile.dto';
import { ProfileService } from '../service/profile.service';
import { ReverseAddressService } from '../service/reverse-address.service';

/**
 * HC-21: địa chỉ dịch vụ có toạ độ (CRUD) và phương thức thanh toán của khách hàng.
 * `@Roles('CUSTOMER')` chặn KTV/admin; mọi truy vấn vẫn lọc `userId` nên không đọc được dữ liệu người khác.
 */
@Roles('CUSTOMER')
@ApiTags('profile')
@ApiBearerAuth()
@Controller()
export class CustomerProfileController {
  constructor(
    private readonly profile: ProfileService,
    private readonly reverse: ReverseAddressService,
  ) {}

  @Get('addresses')
  listAddresses(@CurrentUser() user: AuthenticatedUser): Promise<AddressView[]> {
    return this.profile.listAddresses(user.id);
  }

  /** Đợt 1, B1: gợi ý địa chỉ từ tọa độ GPS/ghim. Phải đứng trước route `addresses/:addressId`. */
  @Get('addresses/reverse')
  reverseAddress(@Query() query: ReverseAddressQueryDto): Promise<AddressSuggestion> {
    return this.reverse.lookup(query as ReverseAddressQuery);
  }

  @Post('addresses')
  createAddress(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: AddressInputDto,
  ): Promise<AddressView> {
    return this.profile.createAddress(user, body as AddressInput);
  }

  @Put('addresses/:addressId')
  updateAddress(
    @CurrentUser() user: AuthenticatedUser,
    @Param('addressId', ParseUUIDPipe) addressId: string,
    @Body() body: AddressInputDto,
  ): Promise<AddressView> {
    return this.profile.updateAddress(user, addressId, body as AddressInput);
  }

  @Delete('addresses/:addressId')
  @HttpCode(204)
  deleteAddress(
    @CurrentUser() user: AuthenticatedUser,
    @Param('addressId', ParseUUIDPipe) addressId: string,
  ): Promise<void> {
    return this.profile.deleteAddress(user, addressId);
  }

  @Put('addresses/:addressId/default')
  setDefaultAddress(
    @CurrentUser() user: AuthenticatedUser,
    @Param('addressId', ParseUUIDPipe) addressId: string,
  ): Promise<AddressView> {
    return this.profile.setDefaultAddress(user, addressId);
  }

  /** Danh mục do server định nghĩa; mỗi tài khoản chỉ thấy giá trị dựng theo chính mình. */
  @Get('payment-methods')
  listPaymentMethods(@CurrentUser() user: AuthenticatedUser): Promise<PaymentMethodView[]> {
    return this.profile.listPaymentMethods(user.id);
  }
}
