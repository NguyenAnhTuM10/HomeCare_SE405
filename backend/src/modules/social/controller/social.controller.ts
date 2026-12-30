/** Các route hồ sơ và nhắn tin dùng hợp đồng shared. */
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { CachedMedia } from '../../../common/http/cached-media.decorator';
import { createZodDto } from 'nestjs-zod';
import {
  addShowcaseItemSchema,
  openDirectThreadSchema,
  recordReferralSchema,
  registerDirectKeySchema,
  sendDirectMessageSchema,
  socialCursorQuerySchema,
  updateSocialProfileSchema,
} from '@homecare/shared';
import { AuthenticatedUser, CurrentUser, Roles } from '../../identity';
import { DirectKeyService } from '../service/direct-key.service';
import { DirectService } from '../service/direct.service';
import { ShowcaseService } from '../service/showcase.service';
import { socialPhotoLimit, SocialService } from '../service/social.service';

class ProfileDto extends createZodDto(updateSocialProfileSchema) {}
class CursorDto extends createZodDto(socialCursorQuerySchema) {}
class ShowcaseDto extends createZodDto(addShowcaseItemSchema) {}
class ClickDto extends createZodDto(recordReferralSchema) {}
class OpenDto extends createZodDto(openDirectThreadSchema) {}
class SendDto extends createZodDto(sendDirectMessageSchema) {}
class KeyDto extends createZodDto(registerDirectKeySchema) {}
const uuid = new ParseUUIDPipe();

@Controller('social')
@Roles('CUSTOMER', 'TECHNICIAN')
export class SocialController {
  constructor(
    private readonly social: SocialService,
    private readonly showcases: ShowcaseService,
    private readonly direct: DirectService,
    private readonly directKeys: DirectKeyService,
  ) {}

  @Get('me')
  me(@CurrentUser() user: AuthenticatedUser) {
    return this.social.me(user.id);
  }

  @Patch('me')
  update(@CurrentUser() user: AuthenticatedUser, @Body() input: ProfileDto) {
    return this.social.update(user.id, input);
  }

  @Get('profiles/:publicId')
  profile(@CurrentUser() user: AuthenticatedUser, @Param('publicId', uuid) id: string) {
    return this.social.profile(user.id, id);
  }

  @Post('photos')
  @UseInterceptors(
    FileInterceptor('photo', { limits: { fileSize: socialPhotoLimit, files: 1, fields: 0 } }),
  )
  upload(@CurrentUser() user: AuthenticatedUser, @UploadedFile() file?: { buffer: Buffer }) {
    return this.social.upload(user.id, file?.buffer);
  }

  // Đường dẫn kèm mã của ảnh (`v`), đổi ảnh là đổi đường dẫn nên nhớ được cả ngày.
  @Get('media/:publicId/:kind')
  @Roles('CUSTOMER', 'TECHNICIAN', 'ADMIN')
  @CachedMedia(86_400)
  async media(@Param('publicId', uuid) id: string, @Param('kind') kind: string) {
    return new StreamableFile(await this.social.media(id, kind), { type: 'image/jpeg' });
  }

  @Put('follows/:publicId')
  follow(@CurrentUser() user: AuthenticatedUser, @Param('publicId', uuid) id: string) {
    return this.social.follow(user.id, id, true);
  }

  @Delete('follows/:publicId')
  unfollow(@CurrentUser() user: AuthenticatedUser, @Param('publicId', uuid) id: string) {
    return this.social.follow(user.id, id, false);
  }

  @Get('profiles/:publicId/followers')
  followers(
    @CurrentUser() user: AuthenticatedUser,
    @Param('publicId', uuid) id: string,
    @Query() query: CursorDto,
  ) {
    return this.social.connections(user.id, id, true, query);
  }

  @Get('profiles/:publicId/following')
  following(
    @CurrentUser() user: AuthenticatedUser,
    @Param('publicId', uuid) id: string,
    @Query() query: CursorDto,
  ) {
    return this.social.connections(user.id, id, false, query);
  }

  @Get('showcase')
  mine(@CurrentUser() user: AuthenticatedUser, @Query() query: CursorDto) {
    return this.showcases.list(user.id, query);
  }

  @Get('profiles/:publicId/showcase')
  showcase(
    @CurrentUser() user: AuthenticatedUser,
    @Param('publicId', uuid) id: string,
    @Query() query: CursorDto,
  ) {
    return this.showcases.list(user.id, query, id);
  }

  @Post('showcase')
  add(@CurrentUser() user: AuthenticatedUser, @Body() input: ShowcaseDto) {
    return this.showcases.add(user.id, input.item);
  }

  @Delete('showcase/:id')
  @HttpCode(204)
  remove(@CurrentUser() user: AuthenticatedUser, @Param('id', uuid) id: string) {
    return this.showcases.remove(user.id, id);
  }

  @Post('clicks')
  @HttpCode(204)
  click(@CurrentUser() user: AuthenticatedUser, @Body() input: ClickDto) {
    return this.showcases.click(user.id, input);
  }

  @Post('threads')
  @HttpCode(200)
  open(@CurrentUser() user: AuthenticatedUser, @Body() input: OpenDto) {
    return this.direct.open(user.id, input);
  }

  @Get('threads')
  threads(@CurrentUser() user: AuthenticatedUser) {
    return this.direct.list(user.id);
  }

  @Get('threads/:id')
  thread(@CurrentUser() user: AuthenticatedUser, @Param('id', uuid) id: string) {
    return this.direct.detail(user.id, id);
  }

  @Put('keys')
  registerKey(@CurrentUser() user: AuthenticatedUser, @Body() input: KeyDto) {
    return this.directKeys.register(user.id, input.publicKey);
  }

  @Get('threads/:id/keys')
  keys(@CurrentUser() user: AuthenticatedUser, @Param('id', uuid) id: string) {
    return this.directKeys.ofThread(user.id, id);
  }

  @Get('threads/:id/messages')
  messages(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', uuid) id: string,
    @Query() query: CursorDto,
  ) {
    return this.direct.messages(user.id, id, query);
  }

  @Post('threads/:id/messages')
  @HttpCode(200)
  send(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', uuid) id: string,
    @Body() input: SendDto,
  ) {
    return this.direct.send(user.id, id, input);
  }

  @Post('threads/:id/accept')
  @HttpCode(200)
  accept(@CurrentUser() user: AuthenticatedUser, @Param('id', uuid) id: string) {
    return this.direct.accept(user.id, id);
  }

  @Post('threads/:id/decline')
  @HttpCode(204)
  decline(@CurrentUser() user: AuthenticatedUser, @Param('id', uuid) id: string) {
    return this.direct.decline(user.id, id);
  }

  @Post('threads/:id/read')
  @HttpCode(204)
  read(@CurrentUser() user: AuthenticatedUser, @Param('id', uuid) id: string) {
    return this.direct.read(user.id, id);
  }
}
