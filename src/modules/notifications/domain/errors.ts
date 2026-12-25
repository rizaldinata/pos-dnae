import { DomainError } from "@/shared/kernel/errors";

/** Env Firebase/FCM belum lengkap; pengiriman push harus di-skip. */
export class PushNotConfiguredError extends DomainError {
  public readonly code = "PUSH_NOT_CONFIGURED";

  constructor() {
    super("Konfigurasi Firebase Cloud Messaging belum lengkap");
  }
}
