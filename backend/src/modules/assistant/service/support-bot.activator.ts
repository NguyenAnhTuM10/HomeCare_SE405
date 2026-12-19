import { Injectable, OnModuleInit } from '@nestjs/common';
import { AppConfig } from '../../../common/config/app-config';
import { SupportBotSwitch } from '../../support';

/**
 * Turns the support bot on for new tickets (HC-95), in the `api` role only (AssistantModule is not in the worker),
 * when a model key is configured. Without a key new tickets go straight to the staff queue (reason NO_BOT).
 */
@Injectable()
export class SupportBotActivator implements OnModuleInit {
  constructor(
    private readonly config: AppConfig,
    private readonly bot: SupportBotSwitch,
  ) {}

  onModuleInit(): void {
    if (this.config.get('AI_API_KEY')) this.bot.enable();
  }
}
