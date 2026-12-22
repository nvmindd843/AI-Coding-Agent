import { S3Client, GetObjectCommand, DeleteObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { config } from '../config.js';

/**
 * Read and delete access to the recording bucket. LiveKit WRITES the footage
 * with its own credentials; this app only ever hands out short-lived signed
 * links for authorised faculty and deletes files when retention runs out.
 * The bucket stays private: nothing here makes an object public.
 */

export function createStorage(cfg = config.proctor.storage) {
  let client = null;
  const s3 = () =>
    (client ??= new S3Client({
      region: cfg.region,
      endpoint: cfg.endpoint || undefined,
      forcePathStyle: cfg.forcePathStyle,
      credentials: { accessKeyId: cfg.accessKey, secretAccessKey: cfg.secret },
    }));

  return {
    /** A link that works for `ttlSeconds` (default 5 minutes), then is dead. */
    async signedUrl(key, { ttlSeconds = 300, filename } = {}) {
      return getSignedUrl(
        s3(),
        new GetObjectCommand({
          Bucket: cfg.bucket,
          Key: key,
          ...(filename ? { ResponseContentDisposition: `inline; filename="${filename.replace(/"/g, '')}"` } : {}),
        }),
        { expiresIn: ttlSeconds },
      );
    },

    async put(key, body, contentType) {
      await s3().send(new PutObjectCommand({ Bucket: cfg.bucket, Key: key, Body: body, ContentType: contentType }));
    },

    async remove(key) {
      await s3().send(new DeleteObjectCommand({ Bucket: cfg.bucket, Key: key }));
    },
  };
}

let storage = null;
export const getStorage = () => (storage ??= createStorage());
export const setStorageForTests = (s) => {
  storage = s;
};
