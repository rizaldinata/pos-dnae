"use client";

import { useEffect, useState } from "react";
import {
  Banknote,
  ClipboardList,
  Loader2,
  MapPin,
  QrCode,
  Store,
  Truck,
} from "lucide-react";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/shared/ui/dialog";
import { LocationPicker, type LatLng } from "@/shared/ui/location-picker";
import { formatRupiah } from "@/shared/lib/format-rupiah";
import type { CartLine } from "./storefront";

interface CheckoutDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  cart: CartLine[];
  total: number;
  /** Koordinat toko untuk titik awal peta dan estimasi ongkir. */
  storeLocation?: LatLng;
  onOrdered: (orderNo: string, phone: string) => void;
}

interface ShippingEstimate {
  distanceKm: number;
  insideKotaMojokerto: boolean;
  withinFreeRadius: boolean;
  outOfRange: boolean;
  maxDistanceKm: number;
  shippingCost: number;
  zone: "kota-mojokerto" | "radius" | "luar";
  freeReason: "city" | "radius" | null;
}

/**
 * Form pemesanan: data diri, cara penerimaan (ambil di toko / kirim),
 * titik lokasi pengiriman + ongkir, dan metode pembayaran. Tanpa login.
 */
export function CheckoutDialog({
  open,
  onOpenChange,
  cart,
  total,
  storeLocation,
  onOrdered,
}: CheckoutDialogProps) {
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [fulfillment, setFulfillment] = useState<"pickup" | "delivery">(
    "pickup"
  );
  const [location, setLocation] = useState<LatLng | null>(null);
  const [quoteState, setQuoteState] = useState<{
    key: string;
    quote: ShippingEstimate | null;
    error: string | null;
  } | null>(null);
  const [note, setNote] = useState("");
  const [paymentType, setPaymentType] = useState<"cod" | "qris">("cod");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Estimasi dianggap masih berlaku hanya bila titiknya sama dengan yang
  // terakhir dihitung. Status "menghitung" diturunkan dari perbandingan ini,
  // jadi effect di bawah tidak perlu memanggil setState secara sinkron.
  const locationKey = location ? `${location.lat},${location.lng}` : null;
  const quoteMatches = quoteState?.key === locationKey;
  const quote = quoteMatches ? quoteState.quote : null;
  const quoteError = quoteMatches ? quoteState.error : null;
  const quotePending =
    open && fulfillment === "delivery" && location !== null && !quoteMatches;

  // Hitung ongkir setiap titik pengiriman berubah. Estimasi hanya untuk
  // tampilan; server tetap menghitung ulang saat pesanan dibuat.
  useEffect(() => {
    if (!open || fulfillment !== "delivery" || !location) {
      return;
    }

    const key = `${location.lat},${location.lng}`;
    const controller = new AbortController();

    fetch("/api/storefront/shipping-estimate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        latitude: location.lat,
        longitude: location.lng,
      }),
      signal: controller.signal,
    })
      .then(async (response) => {
        const payload = (await response
          .json()
          .catch(() => ({}))) as Partial<ShippingEstimate> & {
          message?: string;
        };
        if (!response.ok) {
          throw new Error(payload.message ?? "Gagal menghitung ongkir");
        }
        return payload as ShippingEstimate;
      })
      .then((payload) => {
        if (!controller.signal.aborted) {
          setQuoteState({ key, quote: payload, error: null });
        }
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) {
          return;
        }
        setQuoteState({
          key,
          quote: null,
          error: err instanceof Error ? err.message : "Gagal menghitung ongkir",
        });
      });

    return () => controller.abort();
  }, [open, fulfillment, location]);

  const shippingCost =
    fulfillment === "delivery" && quote && !quote.outOfRange
      ? quote.shippingCost
      : 0;
  const grandTotal = total + shippingCost;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (pending) {
      return;
    }

    const deliveryLocation = fulfillment === "delivery" ? location : null;
    if (fulfillment === "delivery") {
      if (!deliveryLocation) {
        setError("Silakan tentukan titik lokasi pengiriman terlebih dahulu.");
        return;
      }
      if (quotePending) {
        setError("Tunggu perhitungan ongkir selesai.");
        return;
      }
      if (!quote || quoteError) {
        setError(
          quoteError ??
            "Ongkir belum tersedia. Pilih ulang titik lokasi pengiriman."
        );
        return;
      }
      if (quote.outOfRange) {
        setError(
          `Lokasi berada di luar jangkauan pengiriman (maksimal ${quote.maxDistanceKm} km dari toko).`
        );
        return;
      }
    }

    const deliveryAddress = deliveryLocation
      ? `Titik lokasi (${deliveryLocation.lat.toFixed(6)}, ${deliveryLocation.lng.toFixed(
          6
        )}) - https://maps.google.com/?q=${deliveryLocation.lat.toFixed(
          6
        )},${deliveryLocation.lng.toFixed(6)}`
      : "";

    setPending(true);
    setError(null);
    try {
      const response = await fetch("/api/storefront/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          customerName: name,
          customerPhone: phone,
          fulfillment,
          deliveryLat: deliveryLocation?.lat,
          deliveryLng: deliveryLocation?.lng,
          address: fulfillment === "delivery" ? deliveryAddress : "",
          note,
          paymentType,
          items: cart.map((line) => ({
            variantId: line.variantId,
            qty: line.qty,
          })),
        }),
      });
      const payload = (await response.json().catch(() => ({}))) as {
        message?: string;
        orderNo?: string;
      };
      if (!response.ok || !payload.orderNo) {
        setError(payload.message ?? "Gagal membuat pesanan. Coba lagi.");
        return;
      }
      onOrdered(payload.orderNo, phone);
    } catch {
      setError("Jaringan bermasalah. Coba lagi.");
    } finally {
      setPending(false);
    }
  }

  const deliveryBlocked =
    fulfillment === "delivery" &&
    (quotePending || quote === null || quote.outOfRange);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        side="right"
        className="max-w-md border-white/20 bg-transparent p-6 backdrop-blur-xl"
      >
        <DialogHeader className="pr-12">
          <DialogTitle className="flex items-center gap-2 text-amber-200">
            <ClipboardList className="size-5" aria-hidden />
            <span>Data pemesanan</span>
          </DialogTitle>
          <DialogDescription className="font-medium text-amber-200/90">
            {cart.length} item · Total {formatRupiah(grandTotal)}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="flex flex-col gap-5">
          <div className="flex flex-col gap-2">
            <label htmlFor="order-name" className="text-sm font-medium">
              Nama
            </label>
            <Input
              id="order-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
              maxLength={100}
              placeholder="Nama Anda"
              className="min-h-11 rounded-xl border-white/20 bg-white/10 text-white placeholder:text-white/60 focus-visible:ring-amber-200"
            />
          </div>
          <div className="flex flex-col gap-2">
            <label htmlFor="order-phone" className="text-sm font-medium">
              No. WhatsApp yang bisa dihubungi
            </label>
            <Input
              id="order-phone"
              type="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              required
              placeholder="08xxxxxxxxxx"
              className="min-h-11 rounded-xl border-white/20 bg-white/10 text-white placeholder:text-white/60 focus-visible:ring-amber-200"
            />
          </div>

          <div className="flex flex-col gap-2">
            <label htmlFor="order-note" className="text-sm font-medium">
              Catatan <span className="text-white/60">(opsional)</span>
            </label>
            <Input
              id="order-note"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              maxLength={300}
              placeholder="Mis. titip di pos satpam"
              className="min-h-11 rounded-xl border-white/20 bg-white/10 text-white placeholder:text-white/60 focus-visible:ring-amber-200"
            />
          </div>

          <div
            role="group"
            aria-labelledby="fulfillment-label"
            className="flex flex-col gap-2"
          >
            <span id="fulfillment-label" className="text-sm font-medium">
              Cara penerimaan
            </span>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setFulfillment("pickup")}
                className={`rounded-xl border p-3 text-left text-sm transition-all ${
                  fulfillment === "pickup"
                    ? "border-amber-200 bg-amber-200/15 text-white shadow-xs"
                    : "border-white/20 bg-black/15 text-muted-foreground hover:border-white/40 hover:text-white"
                }`}
              >
                <span className="flex items-center gap-1.5 font-medium">
                  <Store className="size-4" aria-hidden />
                  Ambil di toko
                </span>
                <span className="mt-1 block text-xs opacity-80">
                  Siap diambil setelah dikonfirmasi
                </span>
              </button>
              <button
                type="button"
                onClick={() => setFulfillment("delivery")}
                className={`rounded-xl border p-3 text-left text-sm transition-all ${
                  fulfillment === "delivery"
                    ? "border-amber-200 bg-amber-200/15 text-white shadow-xs"
                    : "border-white/20 bg-black/15 text-muted-foreground hover:border-white/40 hover:text-white"
                }`}
              >
                <span className="flex items-center gap-1.5 font-medium">
                  <Truck className="size-4" aria-hidden />
                  Kirim ke alamat
                </span>
                <span className="mt-1 block text-xs opacity-80">
                  Tentukan titik lokasi
                </span>
              </button>
            </div>
          </div>

          {fulfillment === "delivery" ? (
            <div className="flex flex-col gap-2">
              <span className="text-sm font-medium">
                Titik lokasi pengiriman
              </span>
              <LocationPicker
                value={location}
                onChange={setLocation}
                defaultCenter={storeLocation}
                variant="storefront"
                autoLocate
              />

              <div className="rounded-xl border border-white/15 bg-black/20 p-3 text-xs">
                {quotePending ? (
                  <p className="flex items-center gap-2 text-amber-200">
                    <Loader2 className="size-3.5 animate-spin" aria-hidden />
                    Menghitung jarak &amp; ongkir...
                  </p>
                ) : null}
                {!quotePending && quoteError ? (
                  <p role="alert" className="text-rose-200">
                    {quoteError}
                  </p>
                ) : null}
                {!quotePending && !quoteError && quote ? (
                  <div className="flex flex-col gap-1.5">
                    <div className="flex items-center justify-between">
                      <span className="text-white/70">Jarak</span>
                      <span>{quote.distanceKm.toFixed(1)} km</span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-white/70">Ongkir</span>
                      <span
                        className={
                          quote.outOfRange
                            ? "font-semibold text-rose-200"
                            : quote.freeReason
                              ? "font-semibold text-emerald-300"
                              : "font-semibold text-amber-200"
                        }
                      >
                        {quote.outOfRange
                          ? "Di luar jangkauan"
                          : quote.freeReason
                            ? "Gratis"
                            : formatRupiah(quote.shippingCost)}
                      </span>
                    </div>
                    <p className="text-[11px] text-white/60">
                      {quote.outOfRange
                        ? `Maksimal pengiriman ${quote.maxDistanceKm} km dari toko.`
                        : quote.freeReason === "city"
                          ? "Gratis ongkir — area Kota Mojokerto."
                          : quote.freeReason === "radius"
                            ? "Gratis ongkir — dalam radius 5 km dari toko."
                            : "Tarif Rp2.000 per 2 km setelah 5 km pertama."}
                    </p>
                  </div>
                ) : null}
              </div>
            </div>
          ) : null}

          <div
            role="group"
            aria-labelledby="payment-label"
            className="flex flex-col gap-2"
          >
            <span id="payment-label" className="text-sm font-medium">
              Pembayaran
            </span>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setPaymentType("cod")}
                className={`rounded-xl border p-3 text-left text-sm transition-all ${
                  paymentType === "cod"
                    ? "border-amber-200 bg-amber-200/15 text-white shadow-xs"
                    : "border-white/20 bg-black/15 text-muted-foreground hover:border-white/40 hover:text-white"
                }`}
              >
                <span className="flex items-center gap-1.5 font-medium">
                  <Banknote className="size-4" aria-hidden />
                  Bayar di tempat
                </span>
                <span className="mt-1 block text-xs opacity-80">
                  Tunai saat terima pesanan
                </span>
              </button>
              <button
                type="button"
                onClick={() => setPaymentType("qris")}
                className={`rounded-xl border p-3 text-left text-sm transition-all ${
                  paymentType === "qris"
                    ? "border-amber-200 bg-amber-200/15 text-white shadow-xs"
                    : "border-white/20 bg-black/15 text-muted-foreground hover:border-white/40 hover:text-white"
                }`}
              >
                <span className="flex items-center gap-1.5 font-medium">
                  <QrCode className="size-4" aria-hidden />
                  QRIS
                </span>
                <span className="mt-1 block text-xs opacity-80">
                  Scan &amp; unggah bukti bayar
                </span>
              </button>
            </div>
          </div>

          <div className="rounded-xl border border-white/15 bg-black/20 p-3 text-sm">
            <div className="flex items-center justify-between">
              <span className="text-white/70">Subtotal</span>
              <span>{formatRupiah(total)}</span>
            </div>
            {fulfillment === "delivery" ? (
              <div className="mt-1 flex items-center justify-between">
                <span className="text-white/70">Ongkir</span>
                <span>
                  {quotePending
                    ? "..."
                    : quote?.outOfRange
                      ? "Di luar jangkauan"
                      : formatRupiah(shippingCost)}
                </span>
              </div>
            ) : null}
            <div className="mt-2 flex items-center justify-between border-t border-white/10 pt-2 text-base font-bold">
              <span>Total</span>
              <span className="text-amber-200">{formatRupiah(grandTotal)}</span>
            </div>
          </div>

          {fulfillment === "delivery" ? (
            <p className="flex items-start gap-1.5 text-[11px] text-white/60">
              <MapPin className="mt-0.5 size-3.5 shrink-0" aria-hidden />
              Pastikan titik lokasi tepat agar pesanan diantar ke alamat yang
              benar.
            </p>
          ) : null}

          {error ? (
            <p
              role="alert"
              className="rounded-xl border border-rose-400/40 bg-rose-500/15 px-3 py-2 text-sm text-rose-100"
            >
              {error}
            </p>
          ) : null}

          <Button
            type="submit"
            size="lg"
            className="min-h-12 rounded-xl bg-amber-200 font-semibold text-[#991A1E] shadow-md hover:bg-amber-100"
            loading={pending}
            disabled={pending || cart.length === 0 || deliveryBlocked}
          >
            {pending
              ? "Membuat pesanan..."
              : `Buat pesanan · ${formatRupiah(grandTotal)}`}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
