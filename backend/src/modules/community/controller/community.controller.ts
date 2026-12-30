/**
 * Layer HTTP Cộng đồng (spec §3): phân quyền theo token và chuyển DTO vào service.
 * Ảnh đi qua cùng quyền nhìn thấy bài, với phản hồi riêng tư không lưu cache.
 */
import {
  Body,
  Catch,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  StreamableFile,
  UploadedFile,
  UseFilters,
  UseInterceptors,
  BadRequestException,
  PayloadTooLargeException,
  type ArgumentsHost,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { CachedMedia } from '../../../common/http/cached-media.decorator';
import { AllExceptionsFilter } from '../../../common/http/all-exceptions.filter';
import { AuthenticatedUser, CurrentUser, Roles } from '../../identity';
import {
  AdminCommunityQueryDto,
  CommunityCommentsQueryDto,
  CommunityPostsQueryDto,
  CreateCommunityCommentDto,
  CreateCommunityPostDto,
  CommunityViewDto,
  ModerateCommunityPostDto,
  ReportCommunityPostDto,
} from '../dto/community.dto';
import {
  COMMUNITY_MAX_PHOTO_BYTES,
  CommunityPhotoService,
  invalidCommunityPhoto,
} from '../service/community-photo.service';
import { CommunityCommentService } from '../service/community-comment.service';
import { CommunityModerationService } from '../service/community-moderation.service';
import { CommunityService } from '../service/community.service';

const uuid = new ParseUUIDPipe();

// Multer từ chối multipart hỏng hoặc quá 10 MB trước khi controller nhận được buffer.
@Catch(BadRequestException, PayloadTooLargeException)
class CommunityUploadFilter extends AllExceptionsFilter {
  override catch(_error: unknown, host: ArgumentsHost) {
    super.catch(invalidCommunityPhoto(), host);
  }
}

@ApiTags('community')
@ApiBearerAuth()
@Controller('community')
export class CommunityController {
  constructor(
    private readonly community: CommunityService,
    private readonly commentService: CommunityCommentService,
    private readonly photos: CommunityPhotoService,
  ) {}

  @Post('photos')
  @Roles('CUSTOMER', 'TECHNICIAN')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @UseFilters(CommunityUploadFilter)
  @UseInterceptors(
    FileInterceptor('photo', {
      limits: { fileSize: COMMUNITY_MAX_PHOTO_BYTES, files: 1, fields: 0 },
    }),
  )
  upload(@CurrentUser() user: AuthenticatedUser, @UploadedFile() file?: { buffer: Buffer }) {
    return this.photos.upload(user.id, file?.buffer);
  }

  @Get('posts')
  @Roles('CUSTOMER', 'TECHNICIAN')
  list(@CurrentUser() user: AuthenticatedUser, @Query() query: CommunityPostsQueryDto) {
    return this.community.list(user, query);
  }

  @Post('posts')
  @Roles('CUSTOMER', 'TECHNICIAN')
  create(@CurrentUser() user: AuthenticatedUser, @Body() body: CreateCommunityPostDto) {
    return this.community.createPost(user, body);
  }

  @Get('posts/:id')
  @Roles('CUSTOMER', 'TECHNICIAN')
  detail(@CurrentUser() user: AuthenticatedUser, @Param('id', uuid) id: string) {
    return this.community.detail(user, id);
  }

  @Delete('posts/:id')
  @Roles('CUSTOMER', 'TECHNICIAN')
  @HttpCode(204)
  delete(@CurrentUser() user: AuthenticatedUser, @Param('id', uuid) id: string) {
    return this.community.deletePost(user, id);
  }

  @Get('posts/:id/comments')
  @Roles('CUSTOMER', 'TECHNICIAN')
  comments(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', uuid) id: string,
    @Query() query: CommunityCommentsQueryDto,
  ) {
    return this.commentService.list(user, id, query);
  }

  @Post('posts/:id/comments')
  @Roles('CUSTOMER', 'TECHNICIAN')
  comment(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', uuid) id: string,
    @Body() body: CreateCommunityCommentDto,
  ) {
    return this.commentService.create(user, id, body);
  }

  @Delete('posts/:id/comments/:cid')
  @Roles('CUSTOMER', 'TECHNICIAN')
  @HttpCode(204)
  deleteComment(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', uuid) id: string,
    @Param('cid', uuid) cid: string,
  ) {
    return this.commentService.delete(user, id, cid);
  }

  @Post('posts/:id/comments/:cid/reports')
  @Roles('CUSTOMER', 'TECHNICIAN')
  @HttpCode(204)
  reportComment(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', uuid) id: string,
    @Param('cid', uuid) cid: string,
    @Body() body: ReportCommunityPostDto,
  ) {
    return this.commentService.report(user, id, cid, body);
  }

  @Put('posts/:id/like')
  @Roles('CUSTOMER', 'TECHNICIAN')
  like(@CurrentUser() user: AuthenticatedUser, @Param('id', uuid) id: string) {
    return this.community.setLike(user, id, true);
  }

  @Delete('posts/:id/like')
  @Roles('CUSTOMER', 'TECHNICIAN')
  unlike(@CurrentUser() user: AuthenticatedUser, @Param('id', uuid) id: string) {
    return this.community.setLike(user, id, false);
  }

  @Post('posts/:id/views')
  @HttpCode(200)
  @Roles('CUSTOMER', 'TECHNICIAN')
  view(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', uuid) id: string,
    @Body() body: CommunityViewDto,
  ) {
    return this.community.view(user, id, body);
  }

  @Post('posts/:id/dismiss')
  @HttpCode(204)
  @Roles('CUSTOMER', 'TECHNICIAN')
  dismiss(@CurrentUser() user: AuthenticatedUser, @Param('id', uuid) id: string) {
    return this.community.dismiss(user, id);
  }

  @Post('posts/:id/reports')
  @Roles('CUSTOMER', 'TECHNICIAN')
  @HttpCode(204)
  report(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', uuid) id: string,
    @Body() body: ReportCommunityPostDto,
  ) {
    return this.community.report(user, id, body);
  }

  @Get('media/:postId/:photoId')
  @Roles('CUSTOMER', 'TECHNICIAN', 'ADMIN')
  @CachedMedia()
  async media(
    @CurrentUser() user: AuthenticatedUser,
    @Param('postId', uuid) postId: string,
    @Param('photoId', uuid) photoId: string,
  ) {
    return new StreamableFile(await this.community.media(user, postId, photoId), {
      type: 'image/jpeg',
    });
  }
}

@ApiTags('admin/community')
@ApiBearerAuth()
@Controller('admin/community')
export class AdminCommunityController {
  constructor(private readonly moderation: CommunityModerationService) {}

  @Get('posts')
  @Roles('ADMIN')
  list(@Query() query: AdminCommunityQueryDto) {
    return this.moderation.list(query);
  }

  @Post('posts/:id/moderate')
  @Roles('ADMIN')
  @HttpCode(204)
  moderate(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', uuid) id: string,
    @Body() body: ModerateCommunityPostDto,
  ) {
    return this.moderation.moderate(user, id, body);
  }

  @Get('comments')
  @Roles('ADMIN')
  comments(@Query() query: AdminCommunityQueryDto) {
    return this.moderation.listComments(query);
  }

  @Post('comments/:id/moderate')
  @Roles('ADMIN')
  @HttpCode(204)
  moderateComment(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', uuid) id: string,
    @Body() body: ModerateCommunityPostDto,
  ) {
    return this.moderation.moderateComment(user, id, body);
  }
}
