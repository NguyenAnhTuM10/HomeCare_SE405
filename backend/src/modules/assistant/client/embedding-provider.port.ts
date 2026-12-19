/**
 * Port to the embedding model of the policy search (HC-95, RAG). `GeminiEmbeddingClient` is the real adapter;
 * the tests give a fake one. Vectors are compared by cosine distance, so their length does not matter.
 */

/** Injection token of the active provider: `@Inject(EMBEDDING_PROVIDER) embeddings: EmbeddingProvider` */
export const EMBEDDING_PROVIDER = Symbol('EMBEDDING_PROVIDER');

/** Size of every vector; the column is `vector(768)` (migration 20261219100000_assistant_policy_chunks) */
export const EMBEDDING_DIMENSIONS = 768;

/** A passage of docs/policies/ to index: the document title helps the model place the passage */
export interface EmbeddingDocument {
  title: string;
  text: string;
}

export interface EmbeddingProvider {
  /** One vector per document, in the same order. Throws `AppException` ASSISTANT_NOT_CONFIGURED / ASSISTANT_UNAVAILABLE */
  embedDocuments(documents: EmbeddingDocument[]): Promise<number[][]>;
  /** The vector of a customer's question */
  embedQuery(text: string): Promise<number[]>;
}
