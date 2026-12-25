import { z } from "zod";

export const registerDeviceSchema = z.object({
  fcm_token: z
    .string({ error: "Token perangkat wajib diisi" })
    .min(1, { error: "Token perangkat wajib diisi" })
    .max(4096, { error: "Token perangkat terlalu panjang" }),
  platform: z.enum(["android", "ios"], {
    error: "Platform harus android atau ios",
  }),
  device_name: z
    .string()
    .trim()
    .max(120, { error: "Nama perangkat maksimal 120 karakter" })
    .optional(),
});

export type RegisterDeviceInputDto = z.infer<typeof registerDeviceSchema>;

export const deactivateDeviceSchema = z.object({
  fcm_token: z
    .string({ error: "Token perangkat wajib diisi" })
    .min(1, { error: "Token perangkat wajib diisi" })
    .max(4096, { error: "Token perangkat terlalu panjang" }),
});

export type DeactivateDeviceInputDto = z.infer<typeof deactivateDeviceSchema>;
