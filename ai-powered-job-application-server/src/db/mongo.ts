import {
  GridFSBucket,
  MongoClient,
  type Collection,
  type Db,
  type Document,
} from "mongodb";
import { getServerEnv } from "../env/server";
import { AppError } from "../errors";

/** Approved bucket name — never renamed and never used as a metadata collection. */
export const GRIDFS_BUCKET_NAME = "careerpilotFiles";

type CachedConnection = {
  client: MongoClient;
  dbName: string;
};

/**
 * Cache the driver instance across module reloads / warm serverless
 * invocations. Never store credentials in this object.
 */
const globalForMongo = globalThis as typeof globalThis & {
  __careerpilotMongo?: CachedConnection;
};

export async function getMongo(): Promise<{ client: MongoClient; db: Db }> {
  const env = getServerEnv();
  const cached = globalForMongo.__careerpilotMongo;

  if (cached && cached.dbName === env.MONGODB_DB_NAME) {
    return {
      client: cached.client,
      db: cached.client.db(env.MONGODB_DB_NAME),
    };
  }

  const client = new MongoClient(env.MONGODB_URI, {
    maxPoolSize: 8,
    minPoolSize: 0,
    serverSelectionTimeoutMS: 5_000,
  });

  try {
    await client.connect();
  } catch {
    // A failed connect can leave monitoring sockets/timers behind; release
    // them so retries do not accumulate resources.
    await client.close().catch(() => {});
    // Do not include the URI, host, or driver error text in the public message.
    throw new AppError(
      "DATABASE_UNAVAILABLE",
      "Database is temporarily unavailable. Please try again shortly.",
      503,
    );
  }

  globalForMongo.__careerpilotMongo = {
    client,
    dbName: env.MONGODB_DB_NAME,
  };
  return { client, db: client.db(env.MONGODB_DB_NAME) };
}

export async function getDb(): Promise<Db> {
  return (await getMongo()).db;
}

export async function getCollection<TSchema extends Document>(
  name: string,
): Promise<Collection<TSchema>> {
  return (await getDb()).collection<TSchema>(name);
}

/** Constructs a GridFS handle only; no collection is created until a write. */
export async function getGridFsBucket(): Promise<GridFSBucket> {
  const db = await getDb();
  return new GridFSBucket(db, { bucketName: GRIDFS_BUCKET_NAME });
}
