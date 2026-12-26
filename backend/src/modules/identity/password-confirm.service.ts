/**
 * Xác nhận lại mật khẩu trước thao tác nhạy cảm khi đang đăng nhập (rút tiền từ Ví). Sai 5 lần thì khóa riêng thao
 * tác này 15 phút, đăng nhập bình thường không bị ảnh hưởng. Đếm theo tài khoản, đổi mạng không được thử thêm.
 */
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import Redis from 'ioredis';
import { AppException } from '../../common/http/app.exception';
import { PrismaService } from '../../common/prisma/prisma.service';
import { REDIS } from '../../infra/redis/redis.module';
import { LOGIN_LOCK_SECONDS, LOGIN_MAX_FAILURES, redisKeys } from './identity.types';
import { PasswordService } from './password.service';

/**
 * Giữ một lượt thử TRƯỚC khi kiểm mật khẩu. Tăng và đặt hạn trong một script nên nhiều yêu cầu gửi cùng lúc cũng chỉ
 * có 5 lượt được kiểm. Lượt vượt mức không gia hạn khóa, để chủ tài khoản không bị khóa mãi.
 */
const TAKE_ATTEMPT_SCRIPT = `
local used = redis.call('INCR', KEYS[1])
if used <= tonumber(ARGV[1]) then redis.call('EXPIRE', KEYS[1], ARGV[2]) end
return { used, redis.call('TTL', KEYS[1]) }
`;

@Injectable()
export class PasswordConfirmService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly passwords: PasswordService,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  async assertCorrect(userId: string, password: string): Promise<void> {
    const key = redisKeys.passwordConfirmAttempts(userId);
    const [used, ttl] = (await this.redis.eval(
      TAKE_ATTEMPT_SCRIPT,
      1,
      key,
      LOGIN_MAX_FAILURES,
      LOGIN_LOCK_SECONDS,
    )) as [number, number];
    if (used > LOGIN_MAX_FAILURES)
      throw new AppException(
        'RATE_LIMITED',
        `Bạn đã nhập sai mật khẩu quá nhiều lần. Thử lại sau ${Math.max(1, Math.ceil(ttl / 60))} phút.`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { passwordHash: true },
    });
    if (!user) throw AppException.unauthenticated();
    if (!(await this.passwords.verify(user.passwordHash, password)))
      throw new AppException(
        'AUTH_CURRENT_PASSWORD_INVALID',
        'Mật khẩu không đúng',
        HttpStatus.BAD_REQUEST,
      );
    await this.redis.del(key);
  }
}
