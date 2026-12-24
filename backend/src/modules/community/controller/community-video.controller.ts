/** Multipart ghi ra đĩa và trả luồng phát có hỗ trợ Range. */
import { tmpdir } from 'node:os';
import {
  Controller,
  Get,
  Post,
  Headers,
  Param,
  ParseUUIDPipe,
  Query,
  Res,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { FileInterceptor } from '@nestjs/platform-express';
import { Throttle } from '@nestjs/throttler';
import { MEDIA_LIMIT } from '../../../common/http/cached-media.decorator';
import type { Response } from 'express';
import { COMMUNITY_VIDEO_MAX_BYTES } from '@homecare/shared';
import { AuthenticatedUser, CurrentUser, Public, Roles } from '../../identity';
import { CommunityVideoService } from '../service/community-video.service';

const uuid = new ParseUUIDPipe();

@Controller('community')
export class CommunityVideoController {
  constructor(
    private readonly videos: CommunityVideoService,
    private readonly adapter: HttpAdapterHost,
  ) {}

  @Post('videos')
  @Roles('CUSTOMER', 'TECHNICIAN')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @UseInterceptors(
    FileInterceptor('video', {
      dest: tmpdir(),
      limits: { fileSize: COMMUNITY_VIDEO_MAX_BYTES + 1, files: 1, fields: 0 },
    }),
  )
  upload(
    @CurrentUser() user: AuthenticatedUser,
    @UploadedFile() file?: { path: string; size: number },
  ) {
    return this.videos.upload(user.id, file);
  }

  @Get('videos/:id')
  @Roles('CUSTOMER', 'TECHNICIAN')
  status(@CurrentUser() user: AuthenticatedUser, @Param('id', uuid) id: string) {
    return this.videos.status(user.id, id);
  }

  @Public()
  @Get('video-media/:id/:asset')
  @Throttle(MEDIA_LIMIT)
  async media(
    @Param('id', uuid) id: string,
    @Param('asset') asset: string,
    @Query('expires') expires: string,
    @Query('signature') signature: string,
    @Headers('range') range: string | undefined,
    @Res() res: Response,
  ) {
    const result = await this.videos.media(id, asset, Number(expires), signature, range);
    // Đường dẫn đã ký, sống một tới hai giờ; mặc định của helmet chặn thẻ <video> ở bản web khác cổng.
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    if (asset === 'play') res.setHeader('Accept-Ranges', 'bytes');
    if (result.invalidRange) {
      res.setHeader('Cache-Control', 'no-store');
      res.status(416).setHeader('Content-Range', `bytes */${result.size}`);
      res.end();
      return;
    }
    // Nhớ tới khi chữ ký hết hạn. ETag để trình duyệt chịu ghép các đoạn 206 đã nhớ.
    res.setHeader('Cache-Control', `private, max-age=${result.maxAge}, immutable`);
    res.setHeader('ETag', `"${id}-${asset}-${result.size}"`);
    const part = result.range;
    if (part)
      res.status(206).setHeader('Content-Range', `bytes ${part.start}-${part.end}/${result.size}`);
    const file = new StreamableFile(result.stream, {
      type: result.type,
      length: part ? part.end - part.start + 1 : result.size,
    });
    this.adapter.httpAdapter.reply(res, file, part ? 206 : 200);
  }
}
