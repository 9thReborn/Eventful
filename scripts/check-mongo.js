// Diagnostic, run with: node scripts/check-mongo.js
// Connects OUTSIDE Jest to (1) the in-memory test MongoDB and (2) your local MongoDB,
// and prints each server's version, to show whether the test failure is about the
// MongoDB version or about Jest.
const { MongoMemoryServer } = require("mongodb-memory-server");
const mongoose = require("mongoose");

async function tryConnect(label, uri) {
  try {
    await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 });
    const info = await mongoose.connection.db.admin().serverInfo();
    console.log(`OK      ${label}: MongoDB ${info.version}`);
  } catch (err) {
    console.log(`FAILED  ${label}: ${err.message}`);
  } finally {
    await mongoose.disconnect();
  }
}

(async () => {
  console.log(`Node ${process.version} | mongoose ${mongoose.version}`);
  const server = await MongoMemoryServer.create();
  console.log(
    `In-memory binary: ${server.instanceInfo?.instance?.binary ?? "(unknown path)"}`,
  );
  await tryConnect("in-memory (test) MongoDB", server.getUri("check"));
  await server.stop();
  await tryConnect("local MongoDB", "mongodb://127.0.0.1:27017/check");
})();
