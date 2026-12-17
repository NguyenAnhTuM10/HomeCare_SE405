import { Injectable } from '@nestjs/common';
import type { ServiceDomain } from '@homecare/shared';
import { PrismaService } from '../../../common/prisma/prisma.service';

@Injectable()
export class TechnicianRepository {
  constructor(private readonly prisma: PrismaService) {}

  findActiveBySkill(skill?: ServiceDomain) {
    return this.prisma.technicianProfile.findMany({
      where: {
        dispatchSuspended: false,
        ...(skill ? { skills: { has: skill } } : {}),
        user: { is: { status: 'ACTIVE' } },
      },
      include: { user: { select: { fullName: true } } },
      orderBy: [{ rating: 'desc' }, { completedJobs: 'desc' }, { createdAt: 'asc' }],
    });
  }
}
