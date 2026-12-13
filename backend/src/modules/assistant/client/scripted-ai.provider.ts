import type { AiPart, AiProvider, AiRequest } from './ai-provider.port';

/** What one call returns: the parts of the model's turn, a function of the request, or an error to throw */
export type ScriptedReply = AiPart[] | Error | ((request: AiRequest) => AiPart[]);

/**
 * A model that follows a script, for the unit and e2e tests: no network, no key, same answer every run.
 * `requests` keeps a copy of every request as it was sent, to assert what the agent gave the model.
 */
export class ScriptedAiProvider implements AiProvider {
  readonly requests: AiRequest[] = [];
  private readonly script: ScriptedReply[];

  constructor(...script: ScriptedReply[]) {
    this.script = script;
  }

  /** Forgets the recorded requests and the replies not used yet */
  reset(): void {
    this.requests.length = 0;
    this.script.length = 0;
  }

  /** Adds replies after those not used yet */
  enqueue(...replies: ScriptedReply[]): void {
    this.script.push(...replies);
  }

  generate(request: AiRequest): Promise<AiPart[]> {
    this.requests.push(structuredClone(request));
    const reply = this.script.shift();
    if (reply === undefined)
      return Promise.reject(new Error('ScriptedAiProvider: script is empty'));
    if (reply instanceof Error) return Promise.reject(reply);
    return Promise.resolve(typeof reply === 'function' ? reply(request) : reply);
  }
}

export const scriptedText = (text: string): AiPart[] => [{ kind: 'text', text }];

export const scriptedCall = (
  name: string,
  args: Record<string, unknown> = {},
  callId = `call-${name}`,
): AiPart[] => [{ kind: 'tool_call', callId, name, args }];
