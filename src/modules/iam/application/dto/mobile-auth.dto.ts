import { z } from "zod";

export const mobileLoginSchema = z.object({
  email: z.email({ error: "Format email tidak valid" }),
  password: z
    .string({ error: "Kata sandi wajib diisi" })
    .min(1, { error: "Kata sandi wajib diisi" }),
});

export type MobileLoginInput = z.infer<typeof mobileLoginSchema>;

export const mobileRefreshSchema = z.object({
  refresh_token: z
    .string({ error: "refresh_token wajib diisi" })
    .min(1, { error: "refresh_token wajib diisi" }),
});

export type MobileRefreshInput = z.infer<typeof mobileRefreshSchema>;

export const mobileLogoutSchema = z.object({
  fcm_token: z.string().min(1).max(4096).optional(),
});

export type MobileLogoutInput = z.infer<typeof mobileLogoutSchema>;
