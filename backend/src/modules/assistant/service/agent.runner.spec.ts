import { z } from 'zod';
import type { AuditService } from '../../../common/audit/audit.service';
import { AppException } from '../../../common/http/app.exception';
import { ScriptedAiProvider, scriptedCall, scriptedText } from '../client/scripted-ai.provider';
import { buildSystemPrompt } from '../domain/system-prompt';
import type { AgentToolSet, AssistantTool } from '../tools/assistant-tool';
import {
  AgentRunner,
  CALL_TIMEOUT_MS,
  MAX_ROUNDS,
  TURN_DEADLINE_MS,
  type AgentInput,
} from './agent.runner';
import type { AssistantLimiter } from './assistant-limiter.service';

describe('AgentRunner', () => {
  const searchTool = (): jest.Mocked<AssistantTool> => ({
    name: 'search_services',
    description: 'liệt kê dịch vụ',
    parameters: { type: 'object' },
    argsSchema: z.object({ domain: z.enum(['CLEANING', 'REPAIR']).optional() }).strict(),
    execute: jest.fn().mockResolvedValue({
      result: { services: [{ id: 's1' }] },
      card: { type: 'SERVICES', items: [] },
    }),
  });

  let provider: ScriptedAiProvider;
  let tool: jest.Mocked<AssistantTool>;
  let limiter: { takeProviderCall: jest.Mock };
  let audit: { record: jest.Mock };
  let runner: AgentRunner;
  let input: AgentInput;

  beforeEach(() => {
    provider = new ScriptedAiProvider();
    tool = searchTool();
    limiter = { takeProviderCall: jest.fn().mockResolvedValue(undefined) };
    audit = { record: jest.fn().mockResolvedValue(undefined) };
    const tools: AgentToolSet = {
      declarations: () => [
        { name: tool.name, description: tool.description, parameters: tool.parameters },
      ],
      get: (name: string) => (name === tool.name ? tool : undefined),
    };
    input = {
      userId: 'user-1',
      entry: {
        systemPrompt: buildSystemPrompt,
        tools,
        auditEntity: { type: 'assistant_conversation', id: 'conv-1' },
      },
      history: [],
      text: 'có dịch vụ gì?',
    };
    runner = new AgentRunner(
      provider,
      limiter as unknown as AssistantLimiter,
      audit as unknown as AuditService,
    );
  });
  afterEach(() => jest.restoreAllMocks());

  it('answers in one call when the model needs no tool, giving it the system prompt, the tools and the question', async () => {
    provider.enqueue(scriptedText('Xin chào!'));

    const result = await runner.run(input);

    expect(result).toEqual({
      text: 'Xin chào!',
      cards: [],
      steps: [{ role: 'model', parts: [{ kind: 'text', text: 'Xin chào!' }] }],
    });
    const [request] = provider.requests;
    expect(request.system).toContain('HomeCare');
    expect(request.tools.map((declared) => declared.name)).toEqual(['search_services']);
    expect(request.contents).toEqual([
      { role: 'user', parts: [{ kind: 'text', text: 'có dịch vụ gì?' }] },
    ]);
    expect(request.timeoutMs).toBe(CALL_TIMEOUT_MS);
  });

  it('runs a tool the model calls as the signed-in customer, shows the model its result and collects the card', async () => {
    provider.enqueue(
      scriptedCall('search_services', { domain: 'CLEANING' }),
      scriptedText('Có 1 dịch vụ.'),
    );

    const result = await runner.run(input);

    expect(tool.execute).toHaveBeenCalledWith({ userId: 'user-1' }, { domain: 'CLEANING' });
    expect(provider.requests).toHaveLength(2);
    expect(provider.requests[1].contents.at(-1)).toEqual({
      role: 'tool',
      parts: [
        {
          kind: 'tool_result',
          callId: 'call-search_services',
          name: 'search_services',
          result: { services: [{ id: 's1' }] },
        },
      ],
    });
    expect(result.text).toBe('Có 1 dịch vụ.');
    expect(result.cards).toEqual([{ type: 'SERVICES', items: [] }]);
    // model call, tool result, final answer
    expect(result.steps.map((step) => step.role)).toEqual(['model', 'tool', 'model']);
  });

  it('gives the tools the context of the entry and audits against its entity', async () => {
    const support = { ticketId: 'ticket-1', requestHandoff: jest.fn() };
    input.entry = {
      ...input.entry,
      auditEntity: { type: 'support_ticket', id: 'ticket-1' },
      toolContext: { support },
    };
    provider.enqueue(scriptedCall('search_services'), scriptedText('ok'));

    await runner.run(input);

    expect(tool.execute).toHaveBeenCalledWith({ userId: 'user-1', support }, {});
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ entityType: 'support_ticket', entityId: 'ticket-1' }),
    );
  });

  it('records which tool ran and whether it worked, never its arguments or result', async () => {
    provider.enqueue(scriptedCall('search_services', { domain: 'REPAIR' }), scriptedText('ok'));

    await runner.run(input);

    expect(audit.record).toHaveBeenCalledTimes(1);
    expect(audit.record).toHaveBeenCalledWith({
      action: 'assistant.tool_called',
      entityType: 'assistant_conversation',
      entityId: 'conv-1',
      actorId: 'user-1',
      actorRole: 'CUSTOMER',
      metadata: { tool: 'search_services', ok: true },
    });
  });

  it('tells the model when its arguments are invalid instead of running the tool', async () => {
    provider.enqueue(
      scriptedCall('search_services', { domain: 'REPAIR', userId: 'someone-else' }),
      scriptedText('xin lỗi'),
    );

    await runner.run(input);

    expect(tool.execute).not.toHaveBeenCalled();
    const sent = provider.requests[1].contents.at(-1)?.parts[0];
    expect(sent).toMatchObject({ kind: 'tool_result' });
    expect(JSON.stringify(sent)).toContain('Tham số không hợp lệ');
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ metadata: { tool: 'search_services', ok: false } }),
    );
  });

  it('tells the model when it asks for a tool that does not exist', async () => {
    provider.enqueue(scriptedCall('delete_everything'), scriptedText('không làm được'));

    await runner.run(input);

    expect(JSON.stringify(provider.requests[1].contents.at(-1))).toContain(
      'Không có công cụ delete_everything',
    );
  });

  it('passes a business error of a tool to the model so it can explain it, and lets other errors through', async () => {
    tool.execute.mockRejectedValueOnce(AppException.notFound('Không tìm thấy dịch vụ'));
    provider.enqueue(scriptedCall('search_services'), scriptedText('không có dịch vụ đó'));
    await expect(runner.run(input)).resolves.toMatchObject({ text: 'không có dịch vụ đó' });
    expect(JSON.stringify(provider.requests[1].contents.at(-1))).toContain(
      'Không tìm thấy dịch vụ',
    );

    tool.execute.mockRejectedValueOnce(new Error('database down'));
    provider.enqueue(scriptedCall('search_services'));
    await expect(runner.run(input)).rejects.toThrow('database down');
  });

  it('runs every tool of a round and answers them in one content, in call order', async () => {
    provider.enqueue(
      [
        ...scriptedCall('search_services', { domain: 'CLEANING' }, 'a'),
        ...scriptedCall('search_services', { domain: 'REPAIR' }, 'b'),
      ],
      scriptedText('xong'),
    );

    await runner.run(input);

    const results = provider.requests[1].contents.at(-1)?.parts;
    expect(results?.map((part) => part.kind === 'tool_result' && part.callId)).toEqual(['a', 'b']);
  });

  it('takes a model call from the per-minute budget before each call', async () => {
    provider.enqueue(scriptedCall('search_services'), scriptedText('ok'));
    await runner.run(input);
    expect(limiter.takeProviderCall).toHaveBeenCalledTimes(2);

    limiter.takeProviderCall.mockRejectedValueOnce(
      new AppException('ASSISTANT_UNAVAILABLE', 'bận', 503),
    );
    await expect(runner.run(input)).rejects.toMatchObject({ code: 'ASSISTANT_UNAVAILABLE' });
    expect(provider.requests).toHaveLength(2);
  });

  it('gives up with ASSISTANT_UNAVAILABLE when the model still wants tools after the last round', async () => {
    for (let i = 0; i < MAX_ROUNDS + 1; i++) provider.enqueue(scriptedCall('search_services'));

    await expect(runner.run(input)).rejects.toMatchObject({ code: 'ASSISTANT_UNAVAILABLE' });
    expect(provider.requests).toHaveLength(MAX_ROUNDS);
  });

  it('answers ASSISTANT_UNAVAILABLE when the model returns no text or no parts at all (blocked prompt)', async () => {
    provider.enqueue(scriptedText('   '));
    await expect(runner.run(input)).rejects.toMatchObject({ code: 'ASSISTANT_UNAVAILABLE' });

    provider.enqueue([]);
    await expect(runner.run(input)).rejects.toMatchObject({ code: 'ASSISTANT_UNAVAILABLE' });
  });

  it('marks the turn as answered once the model replied, so the service knows the quota was used', async () => {
    const failedCall = { modelAnswered: false };
    provider.enqueue(new AppException('ASSISTANT_UNAVAILABLE', 'bận', 503));
    await expect(runner.run(input, failedCall)).rejects.toMatchObject({
      code: 'ASSISTANT_UNAVAILABLE',
    });
    expect(failedCall.modelAnswered).toBe(false);

    const blocked = { modelAnswered: false };
    provider.enqueue([]);
    await expect(runner.run(input, blocked)).rejects.toMatchObject({
      code: 'ASSISTANT_UNAVAILABLE',
    });
    expect(blocked.modelAnswered).toBe(true);
  });

  it('limits each call to the time left in the turn, and stops when none is left', async () => {
    const clock = jest.spyOn(Date, 'now');
    clock.mockReturnValueOnce(0).mockReturnValueOnce(TURN_DEADLINE_MS - 5_000);
    provider.enqueue(scriptedText('kịp'));
    await runner.run(input);
    expect(provider.requests[0].timeoutMs).toBe(5_000);

    clock.mockReset();
    clock.mockReturnValueOnce(0).mockReturnValue(TURN_DEADLINE_MS);
    await expect(runner.run(input)).rejects.toMatchObject({ code: 'ASSISTANT_UNAVAILABLE' });
    expect(provider.requests).toHaveLength(1);
  });
});
