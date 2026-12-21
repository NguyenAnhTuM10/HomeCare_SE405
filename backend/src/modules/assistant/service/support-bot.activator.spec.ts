import type { AppConfig } from '../../../common/config/app-config';
import { SupportBotSwitch } from '../../support';
import { SupportBotActivator } from './support-bot.activator';

describe('SupportBotActivator', () => {
  const activate = (key: string) => {
    const bot = new SupportBotSwitch();
    const config = { get: () => key } as unknown as AppConfig;
    new SupportBotActivator(config, bot).onModuleInit();
    return bot.enabled;
  };

  it('turns the support bot on when a model key is configured', () => {
    expect(activate('key')).toBe(true);
  });

  it('leaves it off without a key, so new tickets go straight to staff', () => {
    expect(activate('')).toBe(false);
  });
});
