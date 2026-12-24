// Controller đơn hàng. purchases/:id là đơn cha khi GET, các thao tác dùng id đơn con.
import {
  Controller,
  Post,
  Param,
  ParseUUIDPipe,
  Body,
  UseInterceptors,
  UploadedFile,
  Get,
  Header,
  StreamableFile,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { AuthenticatedUser, CurrentUser, Roles } from '../../identity';
import { Idempotent } from '../../../common/http/idempotency';
import { openReturnSchema, returnReplySchema } from '@homecare/shared';
import { createZodDto } from 'nestjs-zod';
import { ReturnService, MAX_PHOTO_BYTES } from '../service/return.service';
class OpenReturnDto extends createZodDto(openReturnSchema) {}
class ReturnReplyDto extends createZodDto(returnReplySchema) {}

@Roles('CUSTOMER')
@Controller('orders')
export class ReturnController {
  constructor(private readonly service: ReturnService) {}
  @Post('photos')
  @UseInterceptors(
    FileInterceptor('photo', { limits: { fileSize: MAX_PHOTO_BYTES, files: 1, fields: 0 } }),
  )
  upload(@CurrentUser() user: AuthenticatedUser, @UploadedFile() file?: { buffer: Buffer }) {
    return this.service.upload(user.id, file?.buffer);
  }

  @Get(':id/photos/:photoId')
  @Roles('CUSTOMER', 'ADMIN')
  @Header('Cache-Control', 'private, no-store')
  async photo(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('photoId', ParseUUIDPipe) photoId: string,
  ) {
    return new StreamableFile(await this.service.photo(user, id, photoId), { type: 'image/jpeg' });
  }
  // POST /orders/purchases/:id/returns
  @Post('purchases/:id/returns')
  @Idempotent('orders:open')
  open(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() input: OpenReturnDto,
  ) {
    return this.service.open(user.id, id, input);
  }
  // POST /orders/sales/:id/returns
  @Post('sales/:id/returns')
  @Idempotent('orders:reply')
  reply(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() input: ReturnReplyDto,
  ) {
    return this.service.reply(user.id, id, input);
  }
}
