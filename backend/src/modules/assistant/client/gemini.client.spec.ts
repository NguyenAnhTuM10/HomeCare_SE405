import { Logger } from '@nestjs/common';
import type { AppConfig } from '../../../common/config/app-config';
import type { AiContent, AiRequest } from './ai-provider.port';
import { GeminiClient } from './gemini.client';

const configWith = (apiKey: string) =>
  ({
    get: (name: string) => ({ AI_API_KEY: apiKey, AI_MODEL: 'gemini-test' })[name],
  }) as unknown as AppConfig;

const request = (contents: AiContent[], withTools = true): AiRequest => ({
  system: 'hệ thống',
  contents,
  tools: withTools
    ? [
        {
          name: 'get_quote',
          description: 'báo giá',
          parameters: {
            type: 'object',
            properties: {
              serviceId: { type: 'string' },
              addOnIds: { type: 'array', items: { type: 'string' } },
              limit: { type: 'integer', description: 'số lượng' },
            },
            required: ['serviceId'],
          },
        },
      ]
    : [],
  timeoutMs: 5000,
});

interface SentBody {
  systemInstruction: unknown;
  contents: Array<{ role: string; parts: unknown[] }>;
  tools?: Array<{ functionDeclarations: Array<{ parameters: unknown }> }>;
}

const userText = (text: string): AiContent => ({ role: 'user', parts: [{ kind: 'text', text }] });

describe('GeminiClient', () => {
  let fetchMock: jest.SpyInstance;

  const answer = (body: unknown, status = 200) =>
    fetchMock.mockResolvedValue(new Response(JSON.stringify(body), { status }));
  const sentBody = () =>
    JSON.parse((fetchMock.mock.calls[0] as [string, { body: string }])[1].body) as SentBody;

  beforeEach(() => {
    fetchMock = jest.spyOn(globalThis, 'fetch');
    jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    jest.spyOn(Logger.prototype, 'error').mockImplementation();
  });
  afterEach(() => jest.restoreAllMocks());

  it('sends the key in a header only, with the system instruction and capitalised schema types', async () => {
    answer({ candidates: [{ content: { parts: [{ text: 'chào' }] } }] });

    await new GeminiClient(configWith('secret-key')).generate(request([userText('hi')]));

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit & { body: string }];
    expect(url).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-test:generateContent',
    );
    expect(init.headers).toMatchObject({ 'x-goog-api-key': 'secret-key' });
    expect(url + init.body).not.toContain('secret-key');

    const body = sentBody();
    expect(body.systemInstruction).toEqual({ parts: [{ text: 'hệ thống' }] });
    expect(body.contents).toEqual([{ role: 'user', parts: [{ text: 'hi' }] }]);
    expect(body.tools?.[0].functionDeclarations[0].parameters).toEqual({
      type: 'OBJECT',
      properties: {
        serviceId: { type: 'STRING' },
        addOnIds: { type: 'ARRAY', items: { type: 'STRING' } },
        limit: { type: 'INTEGER', description: 'số lượng' },
      },
      required: ['serviceId'],
    });
  });

  it('leaves out `tools` when there are none', async () => {
    answer({ candidates: [{ content: { parts: [{ text: 'ok' }] } }] });
    await new GeminiClient(configWith('k')).generate(request([userText('hi')], false));
    expect(sentBody()).not.toHaveProperty('tools');
  });

  it('maps text and function calls, and keeps each raw part', async () => {
    const callPart = {
      functionCall: { id: 'g1', name: 'get_quote', args: { serviceId: 's1' } },
      thoughtSignature: 'sig-1',
    };
    answer({ candidates: [{ content: { parts: [{ text: 'để tôi xem' }, callPart] } }] });

    const parts = await new GeminiClient(configWith('k')).generate(request([userText('hi')]));

    expect(parts).toEqual([
      { kind: 'text', text: 'để tôi xem', meta: { text: 'để tôi xem' } },
      {
        kind: 'tool_call',
        callId: 'g1',
        name: 'get_quote',
        args: { serviceId: 's1' },
        meta: callPart,
      },
    ]);
  });

  it('gives a call without an id one of its own and keeps a part that holds only a signature', async () => {
    answer({
      candidates: [
        {
          content: {
            parts: [
              { thoughtSignature: 'only-sig' },
              { functionCall: { name: 'search_services' } },
            ],
          },
        },
      ],
    });

    const [signature, call] = await new GeminiClient(configWith('k')).generate(
      request([userText('hi')]),
    );

    expect(signature).toEqual({ kind: 'text', text: '', meta: { thoughtSignature: 'only-sig' } });
    expect(call).toMatchObject({ kind: 'tool_call', name: 'search_services', args: {} });
    expect((call as { callId: string }).callId).toMatch(/^call-\d+$/);
  });

  it('sends the model parts back as received (signature included) and answers a call by its id', async () => {
    const callPart = {
      functionCall: { id: 'g1', name: 'get_quote', args: { serviceId: 's1' } },
      thoughtSignature: 'sig-1',
    };
    answer({ candidates: [{ content: { parts: [{ text: 'xong' }] } }] });

    await new GeminiClient(configWith('k')).generate(
      request([
        userText('báo giá'),
        {
          role: 'model',
          parts: [{ kind: 'tool_call', callId: 'g1', name: 'get_quote', args: {}, meta: callPart }],
        },
        {
          role: 'tool',
          parts: [{ kind: 'tool_result', callId: 'g1', name: 'get_quote', result: { total: 5 } }],
        },
      ]),
    );

    expect(sentBody().contents).toEqual([
      { role: 'user', parts: [{ text: 'báo giá' }] },
      { role: 'model', parts: [callPart] },
      {
        role: 'user',
        parts: [{ functionResponse: { id: 'g1', name: 'get_quote', response: { total: 5 } } }],
      },
    ]);
  });

  it('leaves the id out of a function response when Gemini did not give the call one', async () => {
    answer({ candidates: [{ content: { parts: [{ text: 'xong' }] } }] });

    await new GeminiClient(configWith('k')).generate(
      request([
        {
          role: 'model',
          parts: [
            {
              kind: 'tool_call',
              callId: 'call-1',
              name: 'search_services',
              args: {},
              meta: { functionCall: { name: 'search_services' } },
            },
          ],
        },
        {
          role: 'tool',
          parts: [{ kind: 'tool_result', callId: 'call-1', name: 'search_services', result: {} }],
        },
      ]),
    );

    expect(sentBody().contents[1].parts[0]).toEqual({
      functionResponse: { name: 'search_services', response: {} },
    });
  });

  it('answers ASSISTANT_NOT_CONFIGURED without calling Gemini when there is no key', async () => {
    await expect(
      new GeminiClient(configWith('')).generate(request([userText('hi')])),
    ).rejects.toMatchObject({
      code: 'ASSISTANT_NOT_CONFIGURED',
      status: 503,
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    ['rate limited', 429],
    ['server error', 500],
    ['bad key', 403],
  ])('answers ASSISTANT_UNAVAILABLE when Gemini says %s', async (_name, status) => {
    answer({ error: { status: 'RESOURCE_EXHAUSTED', message: 'quota' } }, status);
    await expect(
      new GeminiClient(configWith('k')).generate(request([userText('hi')])),
    ).rejects.toMatchObject({
      code: 'ASSISTANT_UNAVAILABLE',
      status: 503,
    });
  });

  it('answers ASSISTANT_UNAVAILABLE on a network error or a timeout', async () => {
    fetchMock.mockRejectedValue(new DOMException('timed out', 'TimeoutError'));
    await expect(
      new GeminiClient(configWith('k')).generate(request([userText('hi')])),
    ).rejects.toMatchObject({
      code: 'ASSISTANT_UNAVAILABLE',
    });
  });

  it('returns no parts for an answer without content and logs why, so the agent decides what it means', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn');
    answer({ candidates: [{ finishReason: 'SAFETY' }] });
    await expect(
      new GeminiClient(configWith('k')).generate(request([userText('hi')])),
    ).resolves.toEqual([]);
    expect(warn).toHaveBeenLastCalledWith(expect.stringContaining('SAFETY'));

    answer({ promptFeedback: { blockReason: 'OTHER' } });
    await expect(
      new GeminiClient(configWith('k')).generate(request([userText('hi')])),
    ).resolves.toEqual([]);
    expect(warn).toHaveBeenLastCalledWith(expect.stringContaining('blockReason=OTHER'));
  });

  it('declares a tool with no arguments without `parameters`, which Gemini refuses when empty', async () => {
    answer({ candidates: [{ content: { parts: [{ text: 'ok' }] } }] });
    await new GeminiClient(configWith('k')).generate({
      ...request([userText('hi')]),
      tools: [
        {
          name: 'get_my_addresses',
          description: 'địa chỉ',
          parameters: { type: 'object', properties: {} },
        },
      ],
    });
    expect(sentBody().tools?.[0].functionDeclarations[0]).toEqual({
      name: 'get_my_addresses',
      description: 'địa chỉ',
    });
  });

  it('logs a 4xx other than 429 as an error: it will not pass by retrying', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn');
    const error = jest.spyOn(Logger.prototype, 'error');

    answer({ error: { status: 'INVALID_ARGUMENT' } }, 400);
    await expect(
      new GeminiClient(configWith('k')).generate(request([userText('hi')])),
    ).rejects.toMatchObject({ code: 'ASSISTANT_UNAVAILABLE' });
    expect(error).toHaveBeenLastCalledWith('Gemini answered HTTP 400 INVALID_ARGUMENT');

    answer({ error: { status: 'RESOURCE_EXHAUSTED' } }, 429);
    await expect(
      new GeminiClient(configWith('k')).generate(request([userText('hi')])),
    ).rejects.toMatchObject({ code: 'ASSISTANT_UNAVAILABLE' });
    expect(warn).toHaveBeenLastCalledWith('Gemini answered HTTP 429 RESOURCE_EXHAUSTED');
  });
});
