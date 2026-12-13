import { createApp } from "./app";
import { env } from "./config/env";
import { connectDatabase, disconnectDatabase } from "./lib/db";

async function main(): Promise<void> {
  await connectDatabase(env.MONGODB_URI); // connect before listening: no requests before the DB is ready

  const server = createApp().listen(env.PORT, () => {
    console.log(`Eventful API listening on :${env.PORT} (${env.NODE_ENV})`);
  });

  // Render (and Docker, Ctrl+C) send a signal before stopping the process. Finish in-flight
  // requests and close the DB cleanly instead of being killed mid-write.
  const shutdown = (signal: NodeJS.Signals) => {
    console.log(`${signal} received, shutting down`);
    server.close(() => {
      disconnectDatabase()
        .then(() => process.exit(0))
        .catch(() => process.exit(1));
    });
  };
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
}

main().catch((err: unknown) => {
  console.error("Failed to start:", err);
  process.exit(1);
});
