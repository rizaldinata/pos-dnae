export type NotificationType = "order_new" | "stock_low";

export type NotificationStatus = "pending" | "sent" | "failed" | "skipped";

/** Payload FCM untuk pesanan online baru (semua value string). */
export interface OrderNewNotificationPayload {
  type: "order_new";
  order_id: string;
  order_no: string;
  total: string;
  status: string;
}

/** Payload FCM untuk stok kritis (semua value string). */
export interface StockLowNotificationPayload {
  type: "stock_low";
  variant_id: string;
  name: string;
  stock: string;
  min_stock: string;
  status: string;
}

export type NotificationPayload =
  OrderNewNotificationPayload | StockLowNotificationPayload;

export interface NotificationLog {
  id: string;
  type: NotificationType;
  dedupeKey: string;
  refId: string;
  payload: Record<string, unknown>;
  status: NotificationStatus;
  error: string | null;
  sentAt: string | null;
  createdAt: string;
}
