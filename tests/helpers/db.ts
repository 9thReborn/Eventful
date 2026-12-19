import os from "node:os";
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";

/**
 * Call once at the top of an integration test file:
 *   useTestDatabase();
 * It connects to a fresh, uniquely named database before the file's tests, empties every
 * collection after each test (so tests can't depend on each other's leftovers), and drops
 * the database at the end.
 */
// Jest's default limit is 5 s per test AND per hook. Connecting to MongoDB and building indexes
// can take longer than that, especially on the first run or on a busy laptop, so the DB hooks
// get their own, longer limit. Individual tests keep the default 5 s.
const DB_HOOK_TIMEOUT_MS = 30_000;

/**
 * Call once at the top of an integration test file:
 *   useTestDatabase();
 * It connects to a fresh, uniquely named database before the file's tests, empties every
 * collection after each test (so tests can't depend on each other's leftovers), and drops
 * the database at the end.
 *
 * Each test FILE starts its own in-memory MongoDB, so nothing has to be passed between Jest
 * processes through environment variables. The binary is downloaded once and cached;
 * starting a server takes about a second. Collections are emptied after each test, so tests
 * can't depend on each other's leftovers.
 */
export function useTestDatabase(): void {
  let server: MongoMemoryServer | undefined;

  //   beforeAll(async () => {
  //     const base = process.env.MONGO_TEST_URI;
  //     if (!base)
  //       throw new Error(
  //         "MONGO_TEST_URI not set: is tests/global-setup.ts configured?",
  //       );
  //     const url = new URL(base);
  //     url.pathname = `/test-${randomUUID()}`;
  //     await mongoose.connect(url.toString());
  //     // Build unique/TTL indexes now. Otherwise a duplicate-email test could run before the
  //     // unique index exists and wrongly pass.
  //     await mongoose.connection.syncIndexes();
  //   }, DB_HOOK_TIMEOUT_MS);

  beforeAll(async () => {
    server = await MongoMemoryServer.create();
    // serverSelectionTimeoutMS: if MongoDB can't be reached, fail after 5 s with a clear
    // error, instead of Mongoose silently queuing operations until something times out.
    await mongoose.connect(server.getUri("eventful-test"), {
      serverSelectionTimeoutMS: 5_000,
      // Why `runtimeAdapters`: the MongoDB driver (v7.9) loads Node's `os` module with a dynamic
      // import(). Jest runs each test file in a sandbox that can't do dynamic imports, so the
      // driver's handshake silently went out empty and MongoDB rejected it ("Missing required
      // sub-document 'driver'"). Handing the driver `os` directly skips that import.
      // Only tests need this; the real app runs in plain Node, where import() works.
      runtimeAdapters: { os },
    });
    // Build unique/TTL indexes now. Otherwise a duplicate-email test could run before the
    // unique index exists and wrongly pass.
    await mongoose.connection.syncIndexes();
  }, DB_HOOK_TIMEOUT_MS);

  afterEach(async () => {
    const collections = await mongoose.connection.db?.collections();
    await Promise.all((collections ?? []).map((c) => c.deleteMany({})));
  }, DB_HOOK_TIMEOUT_MS);

  afterAll(async () => {
    // Only clean up what actually started. If beforeAll failed, calling dropDatabase() on a
    // connection that never opened would hang for 10 s and hide the real error.
    if (mongoose.connection.readyState === 1) await mongoose.disconnect();
    await server?.stop();
  }, DB_HOOK_TIMEOUT_MS);
}
