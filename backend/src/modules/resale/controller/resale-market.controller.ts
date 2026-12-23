/**
 * Layer controller: nhận yêu cầu xem tin và lấy số của khách theo spec §7.
 * Xác thực vai trò và chuyển dữ liệu đã kiểm tra xuống service.
 * Spring: @RestController. Đường đi: app người mua → đây → ResaleMarketService.
 */
import {
  Controller,
  Get,
  Header,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AuthenticatedUser, CurrentUser, Roles } from '../../identity';
import { ResaleMarketQueryDto } from '../dto/resale.dto';
import { ResaleMarketService } from '../service/resale-market.service';

@ApiTags('resale')
@ApiBearerAuth()
@Controller('resale/listings')
@Roles('CUSTOMER')
export class ResaleMarketController {
  constructor(private readonly market: ResaleMarketService) {}

  @Get()
  list(@CurrentUser() user: AuthenticatedUser, @Query() query: ResaleMarketQueryDto) {
    return this.market.list(user.id, query);
  }

  @Get(':id')
  @Header('Cache-Control', 'private, no-store')
  detail(@CurrentUser() user: AuthenticatedUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.market.detail(user.id, id);
  }

  @Post(':id/phone')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  phone(@CurrentUser() user: AuthenticatedUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.market.phone(user.id, id);
  }
}
