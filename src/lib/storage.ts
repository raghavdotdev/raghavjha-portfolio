import "server-only";
import { GetObjectCommand, PutObjectCommand, DeleteObjectsCommand, ListObjectsV2Command, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

let client: S3Client | undefined;
const s3 = () => client ??= new S3Client({
  endpoint: process.env.S3_ENDPOINT, region: process.env.S3_REGION || "auto", forcePathStyle: true,
  credentials: { accessKeyId: process.env.S3_ACCESS_KEY_ID!, secretAccessKey: process.env.S3_SECRET_ACCESS_KEY! },
  requestChecksumCalculation: "WHEN_REQUIRED", responseChecksumValidation: "WHEN_REQUIRED",
});
const Bucket = () => process.env.S3_BUCKET || "media";

/** Long enough to outlast a film with a dinner break in the middle. */
export const signGet = (Key: string, expiresIn = 6 * 3600) =>
  getSignedUrl(s3(), new GetObjectCommand({ Bucket: Bucket(), Key }), { expiresIn });
export const signPut = (Key: string, ContentType: string) =>
  getSignedUrl(s3(), new PutObjectCommand({ Bucket: Bucket(), Key, ContentType }), { expiresIn: 3600 });

export async function readText(Key: string) {
  const r = await s3().send(new GetObjectCommand({ Bucket: Bucket(), Key }));
  return r.Body!.transformToString();
}
export async function removePrefix(Prefix: string) {
  for (;;) {
    const page = await s3().send(new ListObjectsV2Command({ Bucket: Bucket(), Prefix }));
    if (!page.Contents?.length) return;
    await s3().send(new DeleteObjectsCommand({ Bucket: Bucket(), Delete: { Objects: page.Contents.map((o) => ({ Key: o.Key! })) } }));
  }
}
