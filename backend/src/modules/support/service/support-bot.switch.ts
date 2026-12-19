import { Injectable } from '@nestjs/common';

/**
 * Whether a support bot answers new tickets (HC-59). The bot module (assistant, HC-95) calls
 * `enable()` in `onModuleInit` of the `api` role when it is configured; until then new tickets go
 * straight to the staff queue (status WAITING_STAFF, reason NO_BOT). Same on every replica: it is
 * decided by configuration, not by runtime state.
 */
@Injectable()
export class SupportBotSwitch {
  private on = false;

  enable(): void {
    this.on = true;
  }

  get enabled(): boolean {
    return this.on;
  }
}
