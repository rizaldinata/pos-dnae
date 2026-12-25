export type DevicePlatform = "android" | "ios";

export interface DeviceToken {
  id: string;
  userId: string;
  fcmToken: string;
  platform: DevicePlatform;
  deviceName: string | null;
  isActive: boolean;
  lastSeenAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface RegisterDeviceInput {
  fcmToken: string;
  platform: DevicePlatform;
  deviceName?: string | null;
}

export interface DeviceTokenRecipient {
  userId: string;
  fcmToken: string;
}
