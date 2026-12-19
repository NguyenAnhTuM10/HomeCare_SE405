import { Module } from '@nestjs/common';
import { CoreModule } from './common/core.module';
import { AssistantIndexModule } from './modules/assistant';

/** Root module of `pnpm assistant:index` (HC-95): the shared kernel and the policy indexer, nothing else */
@Module({
  imports: [CoreModule, AssistantIndexModule],
})
export class AssistantIndexRootModule {}
