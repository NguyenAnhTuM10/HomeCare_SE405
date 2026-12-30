/** Repository khóa công khai mã hóa đầu cuối: nơi duy nhất đọc ghi `direct_keys`, luôn theo một người. */
import { Injectable } from '@nestjs/common';
import { PrismaService, type DbClient } from '../../../common/prisma/prisma.service';

@Injectable()
export class DirectKeyRepository {
  constructor(private readonly db: PrismaService) {}

  /** Mới nhất đứng đầu; phần tử đầu là khóa hiện hành. */
  list(userId: string, tx: DbClient = this.db) {
    return tx.directKey.findMany({
      where: { userId },
      orderBy: [{ createdAt: 'desc' }, { keyId: 'desc' }],
    });
  }

  current(userId: string, tx: DbClient) {
    return tx.directKey.findFirst({
      where: { userId },
      orderBy: [{ createdAt: 'desc' }, { keyId: 'desc' }],
    });
  }

  countSince(userId: string, since: Date, tx: DbClient) {
    return tx.directKey.count({ where: { userId, createdAt: { gte: since } } });
  }

  create(data: { userId: string; keyId: string; publicKey: string }, tx: DbClient) {
    return tx.directKey.create({ data });
  }

  /** Máy cũ đăng ký lại thì khóa đó thành hiện hành lần nữa. */
  touch(userId: string, keyId: string, createdAt: Date, tx: DbClient) {
    return tx.directKey.update({
      where: { userId_keyId: { userId, keyId } },
      data: { createdAt },
    });
  }
}
