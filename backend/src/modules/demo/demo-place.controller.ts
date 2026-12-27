// GET /demo/place: app hỏi có nên hiện nút không. POST: lấy vị trí của chính người bấm làm chỗ trình bày.
import { Body, Controller, Get, HttpCode, Post, UseGuards } from '@nestjs/common';
import { demoPlaceSchema } from '@homecare/shared';
import { createZodDto } from 'nestjs-zod';
import { DemoEnabledGuard } from '../../common/http/demo-enabled.guard';
import { CurrentUser, Roles, type AuthenticatedUser } from '../identity';
import { DemoPlaceService } from './demo-place.service';

class DemoPlaceDto extends createZodDto(demoPlaceSchema) {}

@Roles('CUSTOMER', 'TECHNICIAN')
@UseGuards(DemoEnabledGuard)
@Controller('demo/place')
export class DemoPlaceController {
  constructor(private readonly places: DemoPlaceService) {}

  @Get()
  enabled() {
    return { enabled: true };
  }

  @Post()
  @HttpCode(200)
  set(@CurrentUser() user: AuthenticatedUser, @Body() body: DemoPlaceDto) {
    return this.places.set(user, body);
  }
}
