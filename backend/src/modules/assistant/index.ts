// Public API of the assistant module: other modules import only from here (enforced by ESLint).
// Nothing else is exposed: no other module needs the assistant.
export { AssistantModule } from './assistant.module';
// HC-95: the support bot, for the `worker` role
export { AssistantWorkerModule } from './assistant-worker.module';
