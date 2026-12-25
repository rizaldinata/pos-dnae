import type { AppContainer } from "@/di/container";

/**
 * Pemanggil aman scan notifikasi stok kritis setelah mutasi stok berhasil.
 * Tidak pernah melempar dan tidak mengubah hasil aksi utama.
 */
export async function notifyCriticalStockSafely(
  container: AppContainer
): Promise<void> {
  try {
    await container.notifications.scanCriticalStock.execute();
  } catch {
    // Best-effort: kegagalan notifikasi tidak boleh menggagalkan aksi utama.
  }
}
