import { Logger } from '@nestjs/common';
import type { AppConfig } from '../../../common/config/app-config';
import { EMBEDDING_DIMENSIONS } from './embedding-provider.port';
import { GeminiEmbeddingClient } from './gemini-embedding.client';

const configWith = (apiKey: string) =>
  ({
    get: (name: string) =>
      ({ AI_API_KEY: apiKey, AI_EMBEDDING_MODEL: 'gemini-embedding-test' })[name],
  }) as unknown as AppConfig;

const vector = (value: number) => Array<number>(EMBEDDING_DIMENSIONS).fill(value);

interface SentBody {
  requests: Array<Record<string, unknown>>;
}

describe('GeminiEmbeddingClient', () => {
  let fetchMock: jest.SpyInstance;

  const answer = (body: unknown, status = 200) =>
    fetchMock.mockResolvedValue(new Response(JSON.stringify(body), { status }));
  const sent = (call = 0) => fetchMock.mock.calls[call] as [string, RequestInit & { body: string }];

  beforeEach(() => {
    fetchMock = jest.spyOn(globalThis, 'fetch');
    jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    jest.spyOn(Logger.prototype, 'error').mockImplementation();
  });
  afterEach(() => jest.restoreAllMocks());

  it('embeds documents with their title as RETRIEVAL_DOCUMENT, key in a header only', async () => {
    answer({ embeddings: [{ values: vector(0.1) }, { values: vector(0.2) }] });

    const vectors = await new GeminiEmbeddingClient(configWith('secret-key')).embedDocuments([
      { title: 'Hủy lịch', text: 'Phí hủy\n\nNội dung' },
      { title: 'Bảo hành', text: 'Thời hạn\n\nNội dung' },
    ]);

    const [url, init] = sent();
    expect(url).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-embedding-test:batchEmbedContents',
    );
    expect(init.headers).toMatchObject({ 'x-goog-api-key': 'secret-key' });
    expect(url + init.body).not.toContain('secret-key');
    expect((JSON.parse(init.body) as SentBody).requests[0]).toEqual({
      model: 'models/gemini-embedding-test',
      content: { parts: [{ text: 'Phí hủy\n\nNội dung' }] },
      taskType: 'RETRIEVAL_DOCUMENT',
      title: 'Hủy lịch',
      outputDimensionality: EMBEDDING_DIMENSIONS,
    });
    expect(vectors).toEqual([vector(0.1), vector(0.2)]);
  });

  it('embeds a question as RETRIEVAL_QUERY, without a title', async () => {
    answer({ embeddings: [{ values: vector(0.3) }] });

    const result = await new GeminiEmbeddingClient(configWith('k')).embedQuery('hủy có mất phí?');

    const request = (JSON.parse(sent()[1].body) as SentBody).requests[0];
    expect(request.taskType).toBe('RETRIEVAL_QUERY');
    expect(request).not.toHaveProperty('title');
    expect(result).toEqual(vector(0.3));
  });

  it('sends at most 100 texts per call', async () => {
    fetchMock.mockImplementation((_url: string, init: { body: string }) => {
      const { requests } = JSON.parse(init.body) as SentBody;
      return Promise.resolve(
        new Response(JSON.stringify({ embeddings: requests.map(() => ({ values: vector(1) })) })),
      );
    });
    const documents = Array.from({ length: 150 }, (_, i) => ({ title: 't', text: `${i}` }));

    const vectors = await new GeminiEmbeddingClient(configWith('k')).embedDocuments(documents);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(vectors).toHaveLength(150);
  });

  it('is not configured without a key, and never calls the API', async () => {
    await expect(new GeminiEmbeddingClient(configWith('')).embedQuery('x')).rejects.toMatchObject({
      code: 'ASSISTANT_NOT_CONFIGURED',
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    ['HTTP 429', () => answer({ error: { status: 'RESOURCE_EXHAUSTED' } }, 429)],
    ['HTTP 400', () => answer({ error: { status: 'INVALID_ARGUMENT' } }, 400)],
    ['a network error', () => fetchMock.mockRejectedValue(new TypeError('fetch failed'))],
    ['a vector of the wrong size', () => answer({ embeddings: [{ values: [0.1, 0.2] }] })],
  ])('is unavailable on %s', async (_case, arrange) => {
    arrange();
    await expect(new GeminiEmbeddingClient(configWith('k')).embedQuery('x')).rejects.toMatchObject({
      code: 'ASSISTANT_UNAVAILABLE',
    });
  });
});
