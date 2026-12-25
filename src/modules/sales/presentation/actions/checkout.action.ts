"use server";

import { revalidatePath } from "next/cache";
import { getAppContainer } from "@/di/container";
import { requirePermission } from "@/modules/iam/presentation/actions/require-permission";
import { notifyCriticalStockSafely } from "@/modules/notifications/presentation/notify-critical-stock";
import { isErr } from "@/shared/kernel/result";

export interface ReceiptItemDTO {
  productName: string;
  sku: string;
  qty: number;
  unitPrice: number;
  discount: number;
  subtotal: number;
}

export interface ReceiptPaymentDTO {
  paymentMethodName: string;
  paymentMethodType: string;
  amount: number;
  referenceNo: string | null;
}

export interface ReceiptDTO {
  saleId: string;
  invoiceNo: string;
  status: string;
  createdAt: string;
  cashierName: string;
  subtotal: number;
  discountTotal: number;
  grandTotal: number;
  paidTotal: number;
  changeAmount: number;
  customerPhone: string | null;
  items: ReceiptItemDTO[];
  payments: ReceiptPaymentDTO[];
}

export interface CheckoutActionState {
  success: boolean;
  message: string | null;
  receipt: ReceiptDTO | null;
}

export interface CheckoutFormInput {
  isCredit?: boolean;
  items: {
    variantId: string;
    qty: number;
    discount?: { kind: "percent" | "amount"; value: number };
  }[];
  customerId?: string | null;
  /** No. HP (WhatsApp) pelanggan untuk notifikasi struk; opsional. */
  customerPhone?: string | null;
  transactionDiscount?: { kind: "percent" | "amount"; value: number };
  voucherCode?: string | null;
  /** Jumlah poin yang ditukar (POS-14); nilai rupiah dihitung server. */
  redeemPoints?: number;
  payments: {
    paymentMethodId: string;
    amount: number;
    referenceNo?: string | null;
  }[];
  idempotencyKey: string;
}

export async function checkoutAction(
  input: CheckoutFormInput
): Promise<CheckoutActionState> {
  const guard = await requirePermission("sale.create");
  if (!guard.ok) {
    return { success: false, message: guard.message, receipt: null };
  }

  const container = await getAppContainer();
  const result = await container.sales.checkout.execute(
    { userId: guard.user.id, idempotencyKey: input.idempotencyKey },
    {
      isCredit: input.isCredit ?? false,
      items: input.items,
      transactionDiscount: input.transactionDiscount,
      voucherCode: input.voucherCode ?? null,
      redeemPoints: input.redeemPoints ?? 0,
      payments: input.payments,
      customerId: input.customerId ?? null,
      customerPhone: input.customerPhone?.trim() || null,
    }
  );

  if (isErr(result)) {
    return { success: false, message: result.error.message, receipt: null };
  }

  const { sale, items, payments } = result.data;
  revalidatePath("/stok");
  await notifyCriticalStockSafely(container);

  return {
    success: true,
    message: `Transaksi ${sale.invoiceNo} berhasil`,
    receipt: {
      saleId: sale.id,
      invoiceNo: sale.invoiceNo,
      status: sale.status,
      createdAt: sale.createdAt.toISOString(),
      cashierName: guard.user.fullName,
      subtotal: sale.subtotal.amount,
      discountTotal: sale.discountTotal.amount,
      grandTotal: sale.grandTotal.amount,
      paidTotal: sale.paidTotal.amount,
      changeAmount: sale.changeAmount.amount,
      customerPhone: sale.customerPhone,
      items: items.map((item) => ({
        productName: item.productName,
        sku: item.sku,
        qty: item.qty,
        unitPrice: item.unitPrice.amount,
        discount: item.discount.amount,
        subtotal: item.subtotal.amount,
      })),
      payments: payments.map((p) => ({
        paymentMethodName: p.paymentMethodName,
        paymentMethodType: p.paymentMethodType,
        amount: p.amount.amount,
        referenceNo: p.referenceNo,
      })),
    },
  };
}

export interface NotifyWhatsAppState {
  success: boolean;
  message: string;
}

/**
 * Kirim notifikasi struk WhatsApp (lewat WAHA) ke no. HP pelanggan yang
 * diinput saat checkout. Struk & nomor dibaca ulang dari database di server.
 */
export async function sendReceiptWhatsAppAction(
  saleId: string
): Promise<NotifyWhatsAppState> {
  const guard = await requirePermission("sale.create");
  if (!guard.ok) {
    return { success: false, message: guard.message };
  }

  const container = await getAppContainer();
  const result = await container.sales.sendReceiptNotification.execute(saleId);
  if (isErr(result)) {
    return { success: false, message: result.error.message };
  }
  return { success: true, message: "Notifikasi WhatsApp terkirim" };
}

export interface PaymentMethodDTO {
  id: string;
  name: string;
  type: string;
  isCash: boolean;
}

export async function listActivePaymentMethodsAction(): Promise<
  PaymentMethodDTO[]
> {
  const container = await getAppContainer();
  const current = await container.iam.getCurrentUser.execute();
  if (isErr(current) || current.data === null) {
    return [];
  }
  const result = await container.settings.listActivePaymentMethods.execute();
  if (isErr(result)) {
    return [];
  }
  return result.data.map((m) => ({
    id: m.id,
    name: m.name,
    type: m.type,
    isCash: m.isCash,
  }));
}
