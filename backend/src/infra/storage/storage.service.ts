import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { HttpStatus, Injectable, type OnModuleDestroy } from '@nestjs/common';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { AppConfig } from '../../common/config/app-config';
import { AppException } from '../../common/http/app.exception';

const STORAGE_TIMEOUT_MS = 2500;

@Injectable()
export class StorageService implements OnModuleDestroy {
  private readonly client: S3Client;

  constructor(private readonly config: AppConfig) {
    this.client = new S3Client({
      endpoint: config.get('S3_ENDPOINT'),
      region: 'us-east-1',
      forcePathStyle: true,
      maxAttempts: 1,
      requestChecksumCalculation: 'WHEN_REQUIRED',
      credentials: {
        accessKeyId: config.get('S3_ACCESS_KEY'),
        secretAccessKey: config.get('S3_SECRET_KEY'),
      },
    });
  }

  onModuleDestroy(): void {
    this.client.destroy();
  }

  signUpload(scope: string, expiresAt: number): string {
    return createHmac('sha256', this.config.get('JWT_ACCESS_SECRET'))
      .update(JSON.stringify(['storage-upload', scope, expiresAt]))
      .digest('hex');
  }

  assertUploadSignature(scope: string, expiresAt: number, signature: string): void {
    const expected = this.signUpload(scope, expiresAt);
    if (
      !Number.isSafeInteger(expiresAt) ||
      Date.now() >= expiresAt ||
      !/^[a-f0-9]{64}$/.test(signature) ||
      !timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(signature, 'hex'))
    ) {
      throw AppException.forbidden('URL tải ảnh đã hết hạn hoặc không hợp lệ');
    }
  }

  async read(key: string): Promise<Buffer> {
    try {
      const response = await this.client.send(
        new GetObjectCommand({ Bucket: this.config.get('S3_BUCKET'), Key: key }),
        { abortSignal: AbortSignal.timeout(STORAGE_TIMEOUT_MS) },
      );
      if (!response.Body) throw this.unavailable();
      return Buffer.from(await response.Body.transformToByteArray());
    } catch {
      throw this.unavailable();
    }
  }

  async putFile(key: string, contentType: string, path: string): Promise<void> {
    const { size } = await stat(path);
    const body = createReadStream(path);
    try {
      await this.client.send(
        new PutObjectCommand({
          Bucket: this.config.get('S3_BUCKET'),
          Key: key,
          Body: body,
          ContentType: contentType,
          ContentLength: size,
        }),
        { abortSignal: AbortSignal.timeout(60_000) },
      );
    } catch {
      throw this.unavailable();
    } finally {
      body.destroy();
    }
  }

  async stream(key: string, range?: string): Promise<Readable> {
    try {
      const result = await this.client.send(
        new GetObjectCommand({
          Bucket: this.config.get('S3_BUCKET'),
          Key: key,
          Range: range,
        }),
        { abortSignal: AbortSignal.timeout(60_000) },
      );
      if (!(result.Body instanceof Readable)) throw this.unavailable();
      return result.Body;
    } catch {
      throw this.unavailable();
    }
  }

  async remove(key: string): Promise<void> {
    await this.client.send(
      new DeleteObjectCommand({
        Bucket: this.config.get('S3_BUCKET'),
        Key: key,
      }),
      { abortSignal: AbortSignal.timeout(STORAGE_TIMEOUT_MS) },
    );
  }

  async presignPut(key: string): Promise<string> {
    return getSignedUrl(
      this.client,
      new PutObjectCommand({
        Bucket: this.config.get('S3_BUCKET'),
        Key: key,
        IfNoneMatch: '*',
      }),
      { expiresIn: 30 },
    );
  }

  async putOnce(key: string, contentType: string, body: Buffer): Promise<void> {
    let response: Response;
    try {
      response = await fetch(await this.presignPut(key), {
        method: 'PUT',
        headers: { 'Content-Type': contentType, 'If-None-Match': '*' },
        body: new Uint8Array(body),
        redirect: 'error',
        signal: AbortSignal.timeout(STORAGE_TIMEOUT_MS),
      });
      await response.body?.cancel();
    } catch {
      throw this.unavailable();
    }
    if (response.status === 412 || response.status === 409) {
      throw AppException.conflict('CONFLICT', 'Ảnh đã được tải lên');
    }
    if (!response.ok) throw this.unavailable();
  }

  async head(key: string): Promise<{ size: number; contentType?: string } | null> {
    try {
      const object = await this.client.send(
        new HeadObjectCommand({ Bucket: this.config.get('S3_BUCKET'), Key: key }),
        { abortSignal: AbortSignal.timeout(STORAGE_TIMEOUT_MS) },
      );
      return { size: object.ContentLength ?? 0, contentType: object.ContentType };
    } catch (error) {
      if (error instanceof Error && error.name === 'NotFound') return null;
      throw this.unavailable();
    }
  }

  private unavailable(): AppException {
    return new AppException(
      'DEPENDENCY_UNAVAILABLE',
      'Kho lưu trữ ảnh tạm thời không khả dụng',
      HttpStatus.SERVICE_UNAVAILABLE,
    );
  }
}
