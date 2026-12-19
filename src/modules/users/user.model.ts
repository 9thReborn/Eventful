import {
  Schema,
  model,
  type HydratedDocument,
  type InferSchemaType,
} from "mongoose";

/**
 * `as const` makes this a readonly tuple of literals, ['creator', 'eventee'], not string[].
 * `(typeof ROLES)[number]` reads "the type of any element": 'creator' | 'eventee'.
 * The same array feeds the Mongoose enum, the Zod enum and the Role type, so a new role is
 * added in exactly one place.
 */
export const ROLES = ["creator", "eventee"] as const;
export type Role = (typeof ROLES)[number];

const userSchema = new Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 100 },
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
    },
    // select: false: queries never return the hash unless they ask with .select('+passwordHash').
    passwordHash: { type: String, required: true, select: false },
    role: { type: String, enum: ROLES, required: true },
  },
  { timestamps: true },
);

/**
 * The type comes FROM the schema (InferSchemaType), not a hand-written interface next to it.
 * One source of truth, the same idea as z.infer: change the schema and the type follows.
 * Mongoose infers `role` as 'creator' | 'eventee' from the readonly enum, and adds createdAt /
 * updatedAt because of `timestamps: true`.
 */
export type User = InferSchemaType<typeof userSchema>;
// A full Mongoose document (with _id, .save(), ...) rather than plain data.
export type UserDocument = HydratedDocument<User>;

export const UserModel = model("User", userSchema);

/** What the API returns about a user: never the hash, `id` as a string instead of `_id`. */
export interface PublicUser {
  id: string;
  name: string;
  email: string;
  role: Role;
  createdAt: Date;
}

export function toPublicUser(user: UserDocument): PublicUser {
  return {
    id: user._id.toString(),
    name: user.name,
    email: user.email,
    role: user.role,
    createdAt: user.createdAt,
  };
}