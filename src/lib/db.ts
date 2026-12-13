import mongoose from "mongoose";

export async function connectDatabase(uri: string): Promise<void> {
  await mongoose.connect(uri);
  console.log(`MongoDB connected (${mongoose.connection.name})`);
}

export async function disconnectDatabase(): Promise<void> {
  await mongoose.disconnect();
}

/**
 * Mongoose gives readyState as a number (0-3). A lookup table converts it to a word for
 * /health. `as const` turns the values into literal types ('connected', ...), not just `string`.
 */
const STATES = {
  0: "disconnected",
  1: "connected",
  2: "connecting",
  3: "disconnecting",
  99: "uninitialized",
} as const;

export type DbState = (typeof STATES)[keyof typeof STATES] | 'unknown';

export function databaseState(): DbState {
  // readyState is a plain number, so it isn't a key of STATES. With noUncheckedIndexedAccess
  // the lookup can be `undefined`, which forces this fallback.
  const state = STATES[mongoose.connection.readyState as keyof typeof STATES];
  return state ?? 'unknown';
}