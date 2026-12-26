/**
 * Xác nhận lại mật khẩu trước thao tác nhạy cảm khi đang đăng nhập (rút tiền từ Ví). Nhập sai 5 lần thì khóa riêng
 * thao tác này 15 phút, đăng nhập bình thường không bị ảnh hưởng.
 */
import { HttpStatus, Injectable } from '@nestjs/common';
import { AppException } from '../../common/http/app.exception';
import { PrismaService } from '../../common/prisma/prisma.service';
import { LoginThrottleService } from './login-throttle.service';
import { PasswordService } from './password.service';

@Injectable()
export class PasswordConfirmService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly passwords: PasswordService,
    private readonly throttle: LoginThrottleService,
  ) {}

  async assertCorrect(userId: string, password: string): Promise<void> {
    // Dùng chung bộ đếm của đăng nhập nhưng khóa riêng. Mã người dùng đứng ở cả chỗ của IP: đổi mạng không được
    // thử thêm, và một người nhập sai không ảnh hưởng người khác.
    const key = `confirm:${userId}`;
    const lock = await this.throttle.check(key, key);
    if (lock.locked)
      throw new AppException(
        'RATE_LIMITED',
        `Bạn đã nhập sai mật khẩu quá nhiều lần. Thử lại sau ${Math.ceil(lock.retryAfterSeconds / 60)} phút.`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { passwordHash: true },
    });
    if (!user) throw AppException.unauthenticated();
    if (await this.passwords.verify(user.passwordHash, password)) {
      await this.throttle.clearPair(key, key);
      return;
    }
    await this.throttle.recordFailure(key, key);
    throw new AppException(
      'AUTH_CURRENT_PASSWORD_INVALID',
      'Mật khẩu không đúng',
      HttpStatus.BAD_REQUEST,
    );
  }
}
