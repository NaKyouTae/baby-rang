import { BadRequestException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  S3Client,
  PutObjectCommand,
  DeleteObjectCommand,
} from '@aws-sdk/client-s3';
import { randomUUID } from 'crypto';
import sharp from 'sharp';

/**
 * 업로드 파일은 키에 UUID 가 들어가 같은 주소로 다른 내용이 올라올 일이 없다.
 * 그래서 브라우저가 한 번 받은 파일을 다시 묻지 않게 1년 immutable 로 둔다.
 * 이게 없으면 Supabase 기본값(no-cache)이라 홈에 들어올 때마다 이미지를 재검증한다.
 */
const IMMUTABLE_CACHE = 'public, max-age=31536000, immutable';

/**
 * 방 꾸미기 스프라이트의 최대 변 길이(px). 꾸미기 그림은 모두 도트 그림(바닥 한 칸 32×16)이라
 * 가장 큰 가구·벽지도 수백 px 안이다. 이보다 크면 AI 원본처럼 아직 도트로 정리하지 않은 그림이다.
 */
const SPRITE_MAX_PX = 512;

@Injectable()
export class StorageService {
  private s3: S3Client;
  private bucket: string;
  private publicUrl: string;

  constructor(private config: ConfigService) {
    this.bucket = config.get('SUPABASE_S3_BUCKET')!;
    this.publicUrl = config.get('SUPABASE_PUBLIC_URL')!;

    this.s3 = new S3Client({
      region: 'ap-northeast-2',
      endpoint: config.get('SUPABASE_S3_ENDPOINT'),
      credentials: {
        accessKeyId: config.get('SUPABASE_ACCESS_KEY')!,
        secretAccessKey: config.get('SUPABASE_SECRET_KEY')!,
      },
      forcePathStyle: true,
    });
  }

  async upload(file: Express.Multer.File, folder: string): Promise<string> {
    const ext = file.originalname.split('.').pop() || 'jpg';
    return this.put(folder, ext, file.buffer, file.mimetype);
  }

  /**
   * 방 꾸미기 스프라이트 업로드. 도트 그림이라 줄이지 않고 무손실 WebP 로만 바꿔 올린다.
   * 투명 배경을 유지해야 해서 JPEG 는 쓰지 않는다.
   */
  async uploadSprite(buffer: Buffer, folder: string): Promise<string> {
    const webp = await optimizeSprite(buffer);
    return this.put(folder, 'webp', webp, 'image/webp');
  }

  private async put(
    folder: string,
    ext: string,
    body: Buffer,
    contentType: string,
  ): Promise<string> {
    const key = `${folder}/${randomUUID()}.${ext}`;

    await this.s3.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: body,
        ContentType: contentType,
        CacheControl: IMMUTABLE_CACHE,
      }),
    );

    return `${this.publicUrl}/${this.bucket}/${key}`;
  }

  async delete(url: string): Promise<void> {
    const prefix = `${this.publicUrl}/${this.bucket}/`;
    if (!url.startsWith(prefix)) return;
    const key = url.slice(prefix.length);

    await this.s3.send(
      new DeleteObjectCommand({
        Bucket: this.bucket,
        Key: key,
      }),
    );
  }
}

/**
 * 도트 그림을 무손실 WebP 로 바꾼다. 크기는 그대로 둔다.
 * 손실 압축(quality 90)이나 축소는 도트 경계를 번지게 해 색이 수천 개로 늘어난다(8색 그림 → 2,430색).
 * 너무 큰 그림은 받지 않는다 — 줄여서 맞추면 도트가 뭉개지니 정리한 도트 그림을 다시 올리게 한다.
 */
export async function optimizeSprite(buffer: Buffer): Promise<Buffer> {
  const img = sharp(buffer);
  const { width = 0, height = 0 } = await img.metadata();
  if (Math.max(width, height) > SPRITE_MAX_PX) {
    throw new BadRequestException(
      `그림이 너무 큽니다(${width}×${height}). 도트 그림은 긴 변 ${SPRITE_MAX_PX}px 이하여야 합니다 — AI 원본이면 도트로 정리한 뒤 올려 주세요.`,
    );
  }
  return img.webp({ lossless: true }).toBuffer();
}
