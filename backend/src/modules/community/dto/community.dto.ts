/**
 * Layer DTO Cộng đồng (spec §3): chuyển schema strict dùng chung sang Nest.
 * Controller dùng cho phần thân JSON và bộ lọc phân trang.
 */
import {
  adminCommunityQuerySchema,
  communityCommentsQuerySchema,
  communityPostsQuerySchema,
  createCommunityCommentSchema,
  createCommunityPostSchema,
  moderateCommunityPostSchema,
  reportCommunityPostSchema,
} from '@homecare/shared';
import { createZodDto } from 'nestjs-zod';

export class CommunityPostsQueryDto extends createZodDto(communityPostsQuerySchema) {}
export class CommunityCommentsQueryDto extends createZodDto(communityCommentsQuerySchema) {}
export class CreateCommunityPostDto extends createZodDto(createCommunityPostSchema) {}
export class CreateCommunityCommentDto extends createZodDto(createCommunityCommentSchema) {}
export class ReportCommunityPostDto extends createZodDto(reportCommunityPostSchema) {}
export class AdminCommunityQueryDto extends createZodDto(adminCommunityQuerySchema) {}
export class ModerateCommunityPostDto extends createZodDto(moderateCommunityPostSchema) {}
