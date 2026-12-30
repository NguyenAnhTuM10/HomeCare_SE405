/** Service khóa mã hóa đầu cuối: đăng ký khóa công khai và trả khóa của hai người trong một cuộc riêng. */
import { HttpStatus, Injectable } from '@nestjs/common';
import { DIRECT_NEW_KEYS_PER_DAY, type DirectKey, type DirectKeys } from '@homecare/shared';
import { AppException } from '../../../common/http/app.exception';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { PeopleDirectoryService } from '../../people';
import { keyIdOf, parsePublicKey } from '../domain/direct-cipher';
import { keyDto } from '../mapper/direct.mapper';
import { DirectKeyRepository } from '../repository/direct-key.repository';
import { DirectRepository } from '../repository/direct.repository';

@Injectable()
export class DirectKeyService {
  constructor(
    private readonly db: PrismaService,
    private readonly keys: DirectKeyRepository,
    private readonly direct: DirectRepository,
    private readonly people: PeopleDirectoryService,
  ) {}

  /** Gọi lại với khóa đang hiện hành thì không đổi gì. */
  async register(userId: string, publicKey: string): Promise<DirectKey> {
    const bytes = parsePublicKey(publicKey);
    if (!bytes)
      throw new AppException('VALIDATION_FAILED', 'Khóa không hợp lệ', HttpStatus.BAD_REQUEST);
    const keyId = keyIdOf(bytes);
    const row = await this.db.$transaction(async (tx) => {
      // Khóa theo người để hai yêu cầu cùng lúc không vượt hạn mức hay tạo trùng.
      await this.people.lockPair(userId, userId, tx);
      const current = await this.keys.current(userId, tx);
      if (current?.keyId === keyId) return current;
      // Đồng hồ các máy chủ lệch nhau: khóa vừa đăng ký phải luôn là khóa mới nhất.
      const now = new Date(Math.max(Date.now(), (current?.createdAt.getTime() ?? 0) + 1));
      const known = (await this.keys.list(userId, tx)).some((key) => key.keyId === keyId);
      if (known) return this.keys.touch(userId, keyId, now, tx);
      const since = new Date(now.getTime() - 86_400_000);
      if ((await this.keys.countSince(userId, since, tx)) >= DIRECT_NEW_KEYS_PER_DAY)
        throw new AppException(
          'RATE_LIMITED',
          'Bạn đổi máy quá nhiều lần hôm nay, thử lại vào ngày mai',
          HttpStatus.TOO_MANY_REQUESTS,
        );
      return this.keys.create({ userId, keyId, publicKey }, tx);
    });
    return keyDto(row);
  }

  /** Chỉ người trong cuộc riêng; người ngoài và cuộc gian hàng đều trả 404. */
  async ofThread(userId: string, threadId: string): Promise<DirectKeys> {
    const thread = await this.direct.findOwnedThread(threadId, userId);
    if (!thread || thread.shopId) throw AppException.notFound('Không tìm thấy cuộc trò chuyện');
    const peer = thread.userA === userId ? thread.userB : thread.userA;
    const [mine, theirs] = await Promise.all([this.keys.list(userId), this.keys.list(peer)]);
    return { mine: mine.map(keyDto), peer: theirs.map(keyDto) };
  }
}
