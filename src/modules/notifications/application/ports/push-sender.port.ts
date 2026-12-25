import type { Result } from "@/shared/kernel/result";
import type { DomainError } from "@/shared/kernel/errors";

export interface PushMessage {
  title: string;
  body: string;
  /** Semua value string sesuai syarat FCM data. */
  data: Record<string, string>;
}

export interface PushSendResult {
  sent: number;
  invalidTokens: string[];
  failed: number;
}

export interface IPushSender {
  sendToTokens(
    tokens: string[],
    message: PushMessage
  ): Promise<Result<PushSendResult, DomainError>>;
}
