import type { ObjectId } from "mongodb";
import { GridFSBucket } from "mongodb";
import { GRIDFS_BUCKET_NAME } from "../contracts/constants";
import { getGridFsBucket as connectBucket } from "../db/mongo";

export type StoredFile = {
  id: ObjectId;
  filename: string;
  metadata?: Record<string, unknown>;
};

/** Bucket handle only; no collection is created by this call. */
export async function getGridFsBucket(): Promise<GridFSBucket> {
  return connectBucket();
}

export const gridFsBucketName = GRIDFS_BUCKET_NAME;

export async function uploadBytes(
  bucket: GridFSBucket,
  filename: string,
  bytes: Buffer,
  metadata: Record<string, unknown>,
): Promise<ObjectId> {
  const stream = bucket.openUploadStream(filename, { metadata });
  await new Promise<void>((resolve, reject) => {
    stream.once("finish", () => resolve());
    stream.once("error", reject);
    stream.end(bytes);
  });
  return stream.id as ObjectId;
}

export async function readBytes(
  bucket: GridFSBucket,
  id: ObjectId,
): Promise<Buffer> {
  const chunks: Buffer[] = [];
  const stream = bucket.openDownloadStream(id);
  await new Promise<void>((resolve, reject) => {
    stream.on("data", (chunk: Buffer) => chunks.push(chunk));
    stream.once("end", () => resolve());
    stream.once("error", reject);
  });
  return Buffer.concat(chunks);
}

export async function deleteBytes(
  bucket: GridFSBucket,
  id: ObjectId,
): Promise<void> {
  await bucket.delete(id);
}

export type GridFsFileMeta = {
  id: ObjectId;
  length: number;
  uploadDate: Date;
};

/** Lists every file in the bucket (operator sweep only — small 10²-scale bucket). */
export async function listFiles(bucket: GridFSBucket): Promise<GridFsFileMeta[]> {
  const files = await bucket.find({}).toArray();
  return files.map((file) => ({
    id: file._id,
    length: file.length,
    uploadDate: file.uploadDate,
  }));
}
