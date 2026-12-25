import "server-only";
import { cert, getApps, initializeApp, type App } from "firebase-admin/app";
import { getMessaging } from "firebase-admin/messaging";
import type {
  IPushSender,
  PushMessage,
  PushSendResult,
} from "@/modules/notifications/application/ports/push-sender.port";
import { PushNotConfiguredError } from "@/modules/notifications/domain/errors";
import { err, ok, type Result } from "@/shared/kernel/result";
import {
  InvariantViolationError,
  type DomainError,
} from "@/shared/kernel/errors";

const FCM_APP_NAME = "pos-dnae-fcm";
const MAX_MULTICAST_TOKENS = 500;

const INVALID_TOKEN_ERROR_CODES = new Set([
  "messaging/registration-token-not-registered",
  "messaging/invalid-registration-token",
  "messaging/invalid-argument",
]);

export interface FcmMessagingLike {
  sendEachForMulticast(message: {
    tokens: string[];
    notification: { title: string; body: string };
    data: Record<string, string>;
  }): Promise<{
    responses: Array<{
      success: boolean;
      error?: { code?: string; message?: string };
    }>;
    successCount: number;
    failureCount: number;
  }>;
}

export interface FcmPushSenderOptions {
  env?: {
    projectId?: string;
    clientEmail?: string;
    privateKey?: string;
  };
  /** Untuk test; di produksi dibuat lazily dari env Firebase. */
  messaging?: FcmMessagingLike;
}

export class FcmPushSender implements IPushSender {
  constructor(private readonly options: FcmPushSenderOptions = {}) {}

  public async sendToTokens(
    tokens: string[],
    message: PushMessage
  ): Promise<Result<PushSendResult, DomainError>> {
    const uniqueTokens = [...new Set(tokens.filter((t) => t.length > 0))];
    if (uniqueTokens.length === 0) {
      return ok({ sent: 0, invalidTokens: [], failed: 0 });
    }

    let messaging = this.options.messaging;
    if (!messaging) {
      const resolved = this.resolveMessaging();
      if (!resolved.success) {
        return err(resolved.error);
      }
      messaging = resolved.data;
    }

    let sent = 0;
    let failed = 0;
    const invalidTokens: string[] = [];

    try {
      for (let i = 0; i < uniqueTokens.length; i += MAX_MULTICAST_TOKENS) {
        const chunk = uniqueTokens.slice(i, i + MAX_MULTICAST_TOKENS);
        const response = await messaging.sendEachForMulticast({
          tokens: chunk,
          notification: {
            title: message.title,
            body: message.body,
          },
          data: message.data,
        });
        response.responses.forEach((item, index) => {
          if (item.success) {
            sent += 1;
            return;
          }
          failed += 1;
          const token = chunk[index];
          const code = item.error?.code ?? "";
          if (token && INVALID_TOKEN_ERROR_CODES.has(code)) {
            invalidTokens.push(token);
          }
        });
      }
    } catch {
      // Jangan pernah log token/private key; kembalikan error aman.
      return err(new InvariantViolationError("Gagal mengirim notifikasi push"));
    }

    return ok({ sent, invalidTokens, failed });
  }

  private resolveMessaging(): Result<FcmMessagingLike, DomainError> {
    const env = this.options.env ?? {
      projectId: process.env.FIREBASE_PROJECT_ID,
      clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
      privateKey: process.env.FIREBASE_PRIVATE_KEY,
    };
    const projectId = env.projectId ?? "";
    const clientEmail = env.clientEmail ?? "";
    const rawPrivateKey = env.privateKey ?? "";

    if (!projectId.trim() || !clientEmail.trim() || !rawPrivateKey.trim()) {
      return err(new PushNotConfiguredError());
    }

    try {
      const app = getOrCreateFirebaseApp({
        projectId: projectId.trim(),
        clientEmail: clientEmail.trim(),
        privateKey: rawPrivateKey.replace(/\\n/g, "\n"),
      });
      return ok(getMessaging(app) as unknown as FcmMessagingLike);
    } catch {
      return err(new PushNotConfiguredError());
    }
  }
}

function getOrCreateFirebaseApp(config: {
  projectId: string;
  clientEmail: string;
  privateKey: string;
}): App {
  const existing = getApps().find((app) => app.name === FCM_APP_NAME);
  if (existing) {
    return existing;
  }
  return initializeApp(
    {
      credential: cert({
        projectId: config.projectId,
        clientEmail: config.clientEmail,
        privateKey: config.privateKey,
      }),
    },
    FCM_APP_NAME
  );
}
