import { Schema, model, type InferSchemaType } from "mongoose";

/**
 * One row per refresh token ever issued. Rotation = every refresh revokes the old row and
 * creates a new one in the same `family`. The family is one login session's chain of tokens.
 */
const refreshTokenSchema = new Schema(
  {
    user: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    // We store a SHA-256 hash, never the token itself. If the database leaks, the hashes can't
    // be used to log in. A fast hash is enough here (unlike passwords) because the token is
    // 48 random bytes: there's nothing to brute-force.
    tokenHash: { type: String, required: true, unique: true },
    family: { type: String, required: true, index: true },
    revokedAt: { type: Date, default: null },
    // TTL index: MongoDB deletes the row by itself once expiresAt has passed (checked about
    // once a minute). The service still checks expiresAt, because deletion can lag.
    expiresAt: { type: Date, required: true, expires: 0 },
  },
  { timestamps: true },
);

export type RefreshToken = InferSchemaType<typeof refreshTokenSchema>;
export const RefreshTokenModel = model("RefreshToken", refreshTokenSchema);
