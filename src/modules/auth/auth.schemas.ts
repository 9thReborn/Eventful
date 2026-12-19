import { z } from "zod";
import { ROLES } from "../users/user.model";

/**
 * Clean first, then validate. In Zod 4, z.email().trim() checks the format BEFORE trimming,
 * so "  ada@example.com " would be rejected. .pipe() hands the cleaned string to z.email().
 */
const Email = z.string().trim().toLowerCase().pipe(z.email());

export const RegisterSchema = z.object({
  name: z.string().trim().min(2).max(100),
  email: Email,
  password: z.string().min(8, "must be at least 8 characters").max(128),
  role: z.enum(ROLES),
});

export const LoginSchema = z.object({
  email: Email,
  password: z.string().min(1),
});

export const RefreshSchema = z.object({
  refreshToken: z.string().min(1),
});

// z.infer gives the type AFTER parsing (trimmed, lowercased): exactly what the service receives.
export type RegisterInput = z.infer<typeof RegisterSchema>;
export type LoginInput = z.infer<typeof LoginSchema>;
