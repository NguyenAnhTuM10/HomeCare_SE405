import { Injectable } from '@nestjs/common';
import type { RoomAccessChecker, RoomKind } from '@homecare/shared';

type RoomUser = Parameters<RoomAccessChecker>[0];

/**
 * Who may join a resource room. The module that owns the resource registers its rule in
 * `onModuleInit`; realtime never reads other modules' tables. No rule registered = denied.
 */
@Injectable()
export class RoomAccessRegistry {
  private readonly checkers = new Map<RoomKind, RoomAccessChecker>();

  register(kind: RoomKind, checker: RoomAccessChecker): void {
    this.checkers.set(kind, checker);
  }

  async canJoin(kind: RoomKind, user: RoomUser, resourceId: string): Promise<boolean> {
    const checker = this.checkers.get(kind);
    return checker ? checker(user, resourceId) : false;
  }
}
