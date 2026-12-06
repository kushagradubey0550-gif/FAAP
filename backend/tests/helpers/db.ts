/**
 * In-memory MongoDB for tests. To reuse an installed mongod instead of downloading
 * one, set MONGOMS_SYSTEM_BINARY=/path/to/mongod (see backend/README.md).
 */
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import os from 'node:os';

let server: MongoMemoryServer | undefined;

export async function startDb(): Promise<void> {
  server = await MongoMemoryServer.create();
  // Jest runs tests in a CommonJS vm sandbox where the MongoDB driver's dynamic
  // `import('os')` fails silently, leaving the handshake metadata empty (the server
  // then rejects it with "Missing required sub-document 'driver'"). Handing the
  // driver the os module directly avoids that dynamic import.
  await mongoose.connect(server.getUri(), { runtimeAdapters: { os } });
  await Promise.all(Object.values(mongoose.models).map((m) => m.syncIndexes()));
}

export async function clearDb(): Promise<void> {
  for (const collection of Object.values(mongoose.connection.collections)) {
    await collection.deleteMany({});
  }
}

export async function stopDb(): Promise<void> {
  await mongoose.disconnect();
  await server?.stop();
}
