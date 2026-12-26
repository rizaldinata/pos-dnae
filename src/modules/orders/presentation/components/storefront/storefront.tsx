"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  ShoppingBag,
  ShoppingCart,
  Search,
  ArrowRight,
  MapPin,
  Compass,
  Plus,
  Minus,
  Trash2,
  MessageCircle,
  PackageSearch,
  Check,
  RotateCcw,
  ClipboardList,
  Truck,
  CreditCard,
  PackageCheck,
  type LucideIcon,
} from "lucide-react";
import { Badge } from "@/shared/ui/badge";
import { Button } from "@/shared/ui/button";
import { Card, CardContent } from "@/shared/ui/card";
import { Input } from "@/shared/ui/input";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/shared/ui/dialog";
import { formatRupiah } from "@/shared/lib/format-rupiah";
import type {
  StorefrontProduct,
  StorefrontVariant,
} from "@/modules/orders/domain/entities/order";
import { CheckoutDialog } from "./checkout-dialog";

export interface CartLine {
  variantId: string;
  productName: string;
  variantName: string;
  price: number;
  qty: number;
}

interface StorefrontProps {
  products: StorefrontProduct[];
  settings: {
    storeName: string;
    storeAddress: string;
    storePhone: string;
    storeLogoUrl: string;
    storeLatitude: number;
    storeLongitude: number;
  };
}

const MAX_QTY = 99;

// Nomor WhatsApp resmi toko yang dipakai di navbar dan footer.
const STORE_WHATSAPP_NUMBER = "0895 4029 25954";

// Filter, pencarian, dan urutan hanya ditampilkan jika total produk/varian
// katalog sudah cukup banyak (minimal 10 item).
const MIN_ITEMS_FOR_FILTERS = 10;

// Lokasi toko untuk peta (Google Plus Code) dan alamat tampilan.
const STORE_MAP_LOCATION =
  "GC6M+RW Sooko, Mojokerto Regency, East Java, Indonesia";
// Tautan share Google Maps untuk tombol "Buka di Google Maps".
const STORE_MAPS_URL = "https://maps.app.goo.gl/NA6bX4PZBUUWyZ4H8";
const STORE_ADDRESS =
  "Perum Bumi Sooko Permai (BSP) Jln Nilam Blok V No 6, Sooko, Kabupaten Mojokerto";

// Foto produk hero: satu tampil dalam slider, sisanya memudar masuk/keluar.
const HERO_SLIDES = [
  { src: "/dna.svg", alt: "Foto produk dnaé gabin bar cokelat" },
  { src: "/dna-1.svg", alt: "Foto produk dnaé gabin bar varian 1" },
  { src: "/dna-2.svg", alt: "Foto produk dnaé gabin bar varian 2" },
  { src: "/dna-3.svg", alt: "Foto produk dnaé gabin bar varian 3" },
  { src: "/dna-4.svg", alt: "Foto produk dnaé gabin bar varian 4" },
] as const;

// Durasi memudar satu tahap (keluar atau masuk); samakan dengan
// duration-[2000ms] pada transition-opacity elemen foto di hero.
const HERO_FADE_MS = 2000;
// Setelah foto muncul penuh, foto mengambang pelan (animasi hero-float di
// globals.css) tanpa zoom dan tanpa menggeser posisi tata letak.

// Langkah "Cara Pesan" — ditampilkan sebagai waterfall: mengalir dari langkah
// 1 di paling atas sampai langkah 5 di paling bawah.
const ORDER_STEPS: ReadonlyArray<{
  title: string;
  description: string;
  icon: LucideIcon;
}> = [
  {
    title: "Pilih Produk & Varian",
    description:
      "Pilih produk, varian, dan jumlahnya, lalu masukkan ke keranjang.",
    icon: ShoppingCart,
  },
  {
    title: "Isi Data Pemesanan",
    description:
      "Isi nama, nomor WhatsApp, dan alamat pengiriman bila diperlukan.",
    icon: ClipboardList,
  },
  {
    title: "Pilih Metode Penerimaan",
    description: "Pilih ambil langsung di toko atau kirim ke alamat via kurir.",
    icon: Truck,
  },
  {
    title: "Pilih Pembayaran",
    description: "Bayar dengan QRIS atau tunai di tempat (COD).",
    icon: CreditCard,
  },
  {
    title: "Pesanan Diproses & Diterima",
    description:
      "Pesanan diproses toko; pantau statusnya di halaman Cek Pesanan.",
    icon: PackageCheck,
  },
];

function formatWhatsAppLink(
  phone: string,
  storeName: string,
  message?: string
): string | null {
  if (!phone) return null;
  const digits = phone.replace(/\D/g, "");
  if (!digits) return null;
  const normalized = digits.startsWith("0")
    ? `62${digits.slice(1)}`
    : digits.startsWith("62")
      ? digits
      : `62${digits}`;
  const text = encodeURIComponent(
    message ??
      `Halo ${storeName}, saya ingin bertanya seputar produk di katalog online.`
  );
  return `https://wa.me/${normalized}?text=${text}`;
}

export function Storefront({ products, settings }: StorefrontProps) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<string | null>(null);
  const [inStockOnly, setInStockOnly] = useState(false);
  const [sortBy, setSortBy] = useState<
    "default" | "price-asc" | "price-desc" | "name-asc"
  >("default");

  const [cart, setCart] = useState<CartLine[]>([]);
  const [cartOpen, setCartOpen] = useState(false);
  const [checkoutOpen, setCheckoutOpen] = useState(false);

  // Modal detail & pilih varian
  const [activeProduct, setActiveProduct] = useState<StorefrontProduct | null>(
    null
  );
  const [selectedVariant, setSelectedVariant] =
    useState<StorefrontVariant | null>(null);
  const [modalQty, setModalQty] = useState(1);

  // Slider hero: autoplay 7 detik, berhenti sementara saat disentuh/difokus.
  // Pergantian tanpa bergerak: foto lama memudar keluar penuh di posisinya,
  // lalu foto baru memudar masuk. Setelah opacity penuh, foto mengambang
  // pelan (geser halus bolak-balik) sebagai sentuhan hidup.
  const [activeSlide, setActiveSlide] = useState(0);
  const [pendingSlide, setPendingSlide] = useState<number | null>(null);
  const [fadingOut, setFadingOut] = useState(false);
  // Foto mana saja yang sudah muncul penuh dan boleh mulai mengambang.
  // Ditandai per foto agar foto yang sedang memudar keluar tetap melanjutkan
  // gerakannya tanpa "melompat" balik ke posisi awal.
  const [settledSlides, setSettledSlides] = useState<boolean[]>(() =>
    HERO_SLIDES.map(() => false)
  );
  const [slidePaused, setSlidePaused] = useState(false);
  const pointerStartX = useRef<number | null>(null);
  // Apakah halaman sudah di-scroll. Scroll indicator disembunyikan setelah
  // pengunjung mulai menggeser halaman ke bawah.
  const [scrolled, setScrolled] = useState(false);
  const [activeSection, setActiveSection] = useState<string | null>(null);

  const goToSlide = useCallback(
    (index: number) => {
      const target = (index + HERO_SLIDES.length) % HERO_SLIDES.length;
      if (target === (pendingSlide ?? activeSlide)) return;
      // Foto tujuan mulai dari posisi tenang lagi saat memudar masuk.
      setSettledSlides((prev) =>
        prev[target] ? prev.map((v, i) => (i === target ? false : v)) : prev
      );
      setPendingSlide(target);
      setFadingOut(true);
    },
    [activeSlide, pendingSlide]
  );

  // Setelah foto lama memudar sepenuhnya, tampilkan foto berikutnya.
  useEffect(() => {
    if (pendingSlide === null || !fadingOut) return;
    const delay = window.matchMedia("(prefers-reduced-motion: reduce)").matches
      ? 0
      : HERO_FADE_MS;
    const id = setTimeout(() => {
      setActiveSlide(pendingSlide);
      setPendingSlide(null);
      setFadingOut(false);
    }, delay);
    return () => clearTimeout(id);
  }, [pendingSlide, fadingOut]);

  // Begitu foto baru selesai memudar masuk (opacity penuh), mulai gerakan
  // mengambang. Ditunda selama fase memudar agar fade tetap murni tanpa geser.
  useEffect(() => {
    if (fadingOut || pendingSlide !== null) return;
    const delay = window.matchMedia("(prefers-reduced-motion: reduce)").matches
      ? 0
      : HERO_FADE_MS;
    const id = setTimeout(() => {
      setSettledSlides((prev) => {
        if (prev[activeSlide]) return prev;
        const next = prev.slice();
        next[activeSlide] = true;
        return next;
      });
    }, delay);
    return () => clearTimeout(id);
  }, [fadingOut, pendingSlide, activeSlide]);

  useEffect(() => {
    if (slidePaused) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const id = setInterval(() => goToSlide(activeSlide + 1), 7000);
    return () => clearInterval(id);
  }, [slidePaused, activeSlide, goToSlide]);

  // Sembunyikan scroll indicator saat halaman sudah di-scroll ke bawah, dan
  // tandai item navbar yang sesuai dengan section yang sedang terlihat.
  useEffect(() => {
    const sectionIds = ["cara-belanja", "katalog", "kontak"];
    const handleScroll = () => {
      setScrolled(window.scrollY > 0);
      const offset = 120;
      let current: string | null = null;
      for (const id of sectionIds) {
        const el = document.getElementById(id);
        if (!el) continue;
        const rect = el.getBoundingClientRect();
        if (rect.top <= offset && rect.bottom > offset) {
          current = id;
          break;
        }
      }
      setActiveSection(current);
    };
    handleScroll();
    window.addEventListener("scroll", handleScroll, { passive: true });
    window.addEventListener("resize", handleScroll);
    return () => {
      window.removeEventListener("scroll", handleScroll);
      window.removeEventListener("resize", handleScroll);
    };
  }, []);

  // Setiap varian ditampilkan sebagai item katalog tersendiri.
  const catalogItems = useMemo(
    () =>
      products.flatMap((product) =>
        product.variants.map((variant) => ({ product, variant }))
      ),
    [products]
  );
  const totalCatalogItems = catalogItems.length;
  const showFilters = totalCatalogItems >= MIN_ITEMS_FOR_FILTERS;

  const categories = useMemo(() => {
    const names = products
      .map((p) => p.categoryName)
      .filter((name): name is string => name.trim() !== "");
    return [...new Set(names)];
  }, [products]);

  // Hitung jumlah varian per kategori
  const categoryCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const { product } of catalogItems) {
      if (product.categoryName) {
        counts[product.categoryName] = (counts[product.categoryName] ?? 0) + 1;
      }
    }
    return counts;
  }, [catalogItems]);

  const visibleItems = useMemo(() => {
    if (!showFilters) {
      return catalogItems;
    }
    const q = query.trim().toLowerCase();
    const filtered = catalogItems.filter(({ product, variant }) => {
      if (category && product.categoryName !== category) {
        return false;
      }
      if (inStockOnly && !variant.isAvailable) {
        return false;
      }
      if (!q) {
        return true;
      }
      return (
        product.name.toLowerCase().includes(q) ||
        (product.description &&
          product.description.toLowerCase().includes(q)) ||
        variant.name.toLowerCase().includes(q)
      );
    });

    if (sortBy === "price-asc") {
      return [...filtered].sort(
        (a, b) => a.variant.sellPrice - b.variant.sellPrice
      );
    }

    if (sortBy === "price-desc") {
      return [...filtered].sort(
        (a, b) => b.variant.sellPrice - a.variant.sellPrice
      );
    }

    if (sortBy === "name-asc") {
      return [...filtered].sort((a, b) =>
        `${a.product.name} ${a.variant.name}`.localeCompare(
          `${b.product.name} ${b.variant.name}`
        )
      );
    }

    return filtered;
  }, [catalogItems, query, category, inStockOnly, sortBy, showFilters]);

  const cartCount = cart.reduce((sum, line) => sum + line.qty, 0);
  const cartTotal = cart.reduce((sum, line) => sum + line.qty * line.price, 0);

  function addToCart(
    product: StorefrontProduct,
    variant: StorefrontVariant,
    quantity = 1
  ) {
    if (!variant.isAvailable) {
      return;
    }
    setCart((prev) => {
      const existing = prev.find((line) => line.variantId === variant.id);
      if (existing) {
        return prev.map((line) =>
          line.variantId === variant.id
            ? { ...line, qty: Math.min(line.qty + quantity, MAX_QTY) }
            : line
        );
      }
      return [
        ...prev,
        {
          variantId: variant.id,
          productName: product.name,
          variantName: variant.name,
          price: variant.sellPrice,
          qty: quantity,
        },
      ];
    });
    setActiveProduct(null);
    setSelectedVariant(null);
    setModalQty(1);
    setCartOpen(true);
  }

  function openProductDetail(
    product: StorefrontProduct,
    preferredVariant?: StorefrontVariant
  ) {
    const sellable = product.variants.filter((v) => v.isAvailable);
    setActiveProduct(product);
    setSelectedVariant(
      preferredVariant ?? sellable[0] ?? product.variants[0] ?? null
    );
    setModalQty(1);
  }

  function setQty(variantId: string, qty: number) {
    setCart((prev) =>
      qty <= 0
        ? prev.filter((line) => line.variantId !== variantId)
        : prev.map((line) =>
            line.variantId === variantId
              ? { ...line, qty: Math.min(qty, MAX_QTY) }
              : line
          )
    );
  }

  function removeFromCart(variantId: string) {
    setCart((prev) => prev.filter((line) => line.variantId !== variantId));
  }

  function handleOrdered(orderNo: string, phone: string) {
    setCart([]);
    setCheckoutOpen(false);
    setCartOpen(false);
    router.push(
      `/cek-pesanan/${encodeURIComponent(orderNo)}?phone=${encodeURIComponent(phone)}`
    );
  }

  const waOrderLink = formatWhatsAppLink(
    STORE_WHATSAPP_NUMBER,
    settings.storeName || "Toko",
    `Halo ${settings.storeName || "Toko"}, saya ingin melakukan pemesanan produk dari katalog online.`
  );

  return (
    <div className="flex min-h-screen flex-col text-foreground">
      {/* 1. Header / Navbar Utama Pelanggan */}
      <header className="sticky top-0 z-40 w-full bg-primary/70 backdrop-blur-lg transition-all">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
          {/* Logo & Identitas Toko */}
          <Link
            href="/"
            className="flex items-center gap-3 transition-opacity hover:opacity-90"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/logo-dnae.png"
              alt="dnaé gabin bar"
              className="size-10 rounded-xl border border-primary/20 object-cover shadow-sm"
            />
            <div className="flex flex-col">
              <div className="flex items-center gap-1.5">
                <span className="font-bold tracking-tight text-amber-200 sm:text-lg">
                  dnaé gabin bar
                </span>
              </div>
              <span className="text-xs text-muted-foreground">
                by DNA Company
              </span>
            </div>
          </Link>

          {/* Navigasi Desktop */}
          <nav className="hidden h-11 items-center gap-1 rounded-full border border-border/80 px-2 md:flex">
            {[
              { id: "cara-belanja", label: "Cara Belanja" },
              { id: "katalog", label: "Varian Produk" },
              { id: "kontak", label: "Lokasi Toko" },
            ].map((item) => (
              <a
                key={item.id}
                href={`#${item.id}`}
                className={`inline-flex h-9 items-center rounded-full px-3 text-sm transition-colors hover:text-amber-200 ${
                  activeSection === item.id
                    ? "font-bold text-amber-200"
                    : "font-medium text-muted-foreground"
                }`}
              >
                {item.label}
              </a>
            ))}
          </nav>

          {/* Action Kanan: Cek Pesanan & Pesan melalui WhatsApp */}
          <div className="flex items-center gap-2 sm:gap-3">
            <Button
              asChild
              variant="outline"
              size="sm"
              className="hidden bg-transparent shadow-none sm:inline-flex items-center gap-1.5 rounded-full border-border/80 px-3.5 hover:bg-transparent"
            >
              <Link href="/cek-pesanan">
                <PackageSearch className="size-4 text-muted-foreground" />
                <span>Cek Pesanan</span>
              </Link>
            </Button>

            {waOrderLink ? (
              <a
                href={waOrderLink}
                target="_blank"
                rel="noreferrer"
                className="hidden h-11 items-center gap-1.5 whitespace-nowrap rounded-full border border-border/80 bg-transparent px-3.5 text-sm font-medium text-white transition-colors hover:bg-transparent xl:inline-flex"
                title="Pesan melalui WhatsApp"
              >
                <MessageCircle className="size-4 shrink-0" />
                <span>Pesan melalui WhatsApp</span>
              </a>
            ) : null}
          </div>
        </div>
      </header>

      {/* 2. Hero Section: teks rata kiri, foto produk di kanan layar. Pada laptop memenuhi satu layar penuh di bawah navbar (100vh - tinggi navbar). Konten rata tengah vertikal. */}
      <section className="relative overflow-hidden py-14 sm:py-20 lg:flex lg:min-h-[calc(100vh-4rem)] lg:items-center lg:justify-center lg:py-0 text-left">
        {/* Ornamen Latar Belakang Halus */}
        <div className="pointer-events-none absolute -top-24 left-0 -z-10 h-96 w-[700px] -translate-x-1/3 rounded-full bg-primary/15 blur-3xl" />
        <div className="pointer-events-none absolute right-0 top-1/2 -z-10 h-72 w-72 rounded-full bg-amber-500/10 blur-2xl" />

        <div className="mx-auto w-full max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="grid items-center gap-10 lg:grid-cols-2 lg:gap-12">
            {/* Kolom kiri: headline, deskripsi, CTA rata kiri */}
            <div className="flex flex-col items-start text-left max-w-lg">
              {/* Eyebrow Text */}
              <p className="text-base font-medium text-amber-200 mb-3">
                Gabin Bar Ice Cream by dnaé
              </p>

              {/* Headline Utama */}
              <h1 className="text-3xl font-extrabold tracking-tight text-amber-200 sm:text-5xl lg:text-6xl leading-[1.1]">
                Gabin Renyah,
                <br />
                Ice Cream-nya
                <br />
                Bikin Nagih!
              </h1>

              {/* Deskripsi */}
              <p className="mt-5 text-base leading-relaxed text-white sm:text-lg max-w-xl">
                Perpaduan gabin renyah dan ice cream creamy dalam satu gigitan.
                Yuk, temukan rasa favoritmu!
              </p>

              {/* CTA Buttons */}
              <div className="mt-8 flex w-full flex-col gap-3 justify-start items-start sm:flex-row sm:items-start">
                <Button
                  asChild
                  size="lg"
                  className="rounded-full bg-white text-[#991A1E] px-8 font-semibold transition-all hover:bg-[#991A1E] hover:text-white"
                >
                  <a href="#katalog" className="inline-flex items-center gap-2">
                    <ShoppingBag className="size-4" />
                    Mulai Belanja Sekarang
                  </a>
                </Button>
                {waOrderLink ? (
                  <Button
                    asChild
                    variant="outline"
                    size="lg"
                    className="rounded-full border-white/30 bg-transparent text-white px-6 font-semibold shadow-none transition-all hover:bg-white hover:text-[#991A1E]"
                  >
                    <a
                      href={waOrderLink}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5"
                    >
                      <MessageCircle className="size-4" />
                      <span>Pesan melalui WhatsApp</span>
                    </a>
                  </Button>
                ) : null}
              </div>
            </div>

            {/* Kolom kanan: slider foto produk (satu tampil, memudar masuk/keluar) */}
            <div
              className="flex cursor-grab items-center justify-center touch-pan-y select-none active:cursor-grabbing lg:justify-center"
              onMouseEnter={() => setSlidePaused(true)}
              onMouseLeave={() => setSlidePaused(false)}
              onFocus={() => setSlidePaused(true)}
              onBlur={() => setSlidePaused(false)}
              onPointerDown={(e) => {
                pointerStartX.current = e.clientX;
                e.currentTarget.setPointerCapture(e.pointerId);
              }}
              onPointerUp={(e) => {
                if (pointerStartX.current === null) return;
                const delta = e.clientX - pointerStartX.current;
                pointerStartX.current = null;
                if (Math.abs(delta) < 40) return;
                goToSlide(activeSlide + (delta < 0 ? 1 : -1));
              }}
              onPointerCancel={() => {
                pointerStartX.current = null;
              }}
            >
              <div className="relative aspect-square w-full max-w-sm sm:max-w-md lg:max-w-lg">
                {HERO_SLIDES.map((slide, index) => {
                  const isActive = index === activeSlide;
                  // Saat memudar keluar, foto aktif pun ikut transparan tanpa
                  // digeser — hanya opacity yang berubah.
                  const isVisible = isActive && !fadingOut;
                  // Gerakan mengambang baru aktif setelah fade masuk selesai.
                  const isFloating = isActive && settledSlides[index];
                  return (
                    // Lapisan luar murni untuk fade (opacity), lapisan dalam
                    // untuk gerakan mengambang, supaya keduanya tidak saling
                    // mengganggu.
                    <div
                      key={slide.src}
                      aria-hidden={!isVisible}
                      className={`pointer-events-none absolute inset-0 transition-opacity duration-[2000ms] ease-in-out motion-reduce:transition-none ${
                        isVisible ? "z-10 opacity-100" : "z-0 opacity-0"
                      }`}
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={slide.src}
                        alt={slide.alt}
                        loading={index === 0 ? "eager" : "lazy"}
                        draggable={false}
                        className={`h-full w-full object-contain drop-shadow-2xl ${
                          isFloating
                            ? "animate-hero-float motion-reduce:animate-none"
                            : ""
                        }`}
                      />
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>

        <div
          className={`absolute bottom-6 left-1/2 -translate-x-1/2 flex flex-col items-center gap-2 z-30 transition-opacity duration-500 ease-out ${scrolled || cartCount > 0 ? "opacity-0 pointer-events-none" : "opacity-100"}`}
        >
          <div
            aria-hidden
            className="flex flex-col items-center -space-y-2 text-amber-200 drop-shadow-md"
          >
            {[0, 1, 2].map((i) => (
              <svg
                key={i}
                viewBox="0 0 24 12"
                className="h-3 w-6"
                fill="currentColor"
              >
                <path d="M0 0 L12 12 L24 0 Z" />
              </svg>
            ))}
          </div>
          <span className="text-sm font-medium text-amber-200 uppercase tracking-wider">
            Scroll ke bawah
          </span>
        </div>
      </section>

      {/* 3. Section "Cara Pesan" — peta harta karun: rute 1-5 mengalir ke bawah */}
      <section
        id="cara-belanja"
        className="relative scroll-mt-20 overflow-hidden py-14 sm:py-20"
      >
        {/* Latar peta: titik-titik koordinat + kontur cahaya */}
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 opacity-40 [background-image:radial-gradient(circle_at_1px_1px,rgba(255,255,255,0.16)_1px,transparent_0)] [background-size:22px_22px]"
        />
        <div
          aria-hidden
          className="pointer-events-none absolute -left-24 top-1/3 size-72 rounded-full bg-amber-500/10 blur-3xl"
        />
        <Compass
          aria-hidden
          className="pointer-events-none absolute -right-6 top-6 hidden size-32 rotate-12 text-amber-200/20 sm:block dark:text-amber-500/15"
        />
        {/* Tanda X samar khas peta harta karun */}
        <span
          aria-hidden
          className="pointer-events-none absolute -bottom-12 right-2 select-none text-[9rem] font-black leading-none text-red-400/10 sm:text-[13rem]"
        >
          ✕
        </span>

        <div className="relative mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="mx-auto max-w-2xl text-center mb-10">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-[0.2em] text-amber-200">
              <ClipboardList className="size-3.5" aria-hidden />
              Cara Memesan Produk
            </span>
            <h2 className="mt-1 text-2xl font-bold tracking-tight text-amber-200 sm:text-3xl">
              Cara Pesan Gabin Bar Ice Cream by dnaé
            </h2>
            <p className="mt-2 text-sm text-white">
              Ikuti lima langkah mudah berikut untuk memesan produk favorit Anda
              — tanpa perlu registrasi.
            </p>
          </div>

          <div className="relative mx-auto max-w-3xl">
            <ol className="relative flex list-none flex-col gap-3">
              {ORDER_STEPS.map((step, index) => {
                const isLast = index === ORDER_STEPS.length - 1;
                const Icon = step.icon;
                return (
                  <li
                    key={step.title}
                    className="relative flex items-center gap-3 sm:gap-4"
                  >
                    {/* Garis penghubung vertikal ke langkah sebelumnya/berikutnya */}
                    {index > 0 ? (
                      <span
                        aria-hidden
                        className="absolute left-[19px] top-0 h-1/2 border-l-2 border-dashed border-amber-200/40"
                      />
                    ) : null}
                    {!isLast ? (
                      <span
                        aria-hidden
                        className="absolute left-[19px] top-1/2 -bottom-3 border-l-2 border-dashed border-amber-200/40"
                      />
                    ) : null}

                    {/* Nomor langkah */}
                    <div
                      aria-hidden
                      className={`relative z-10 flex size-10 shrink-0 items-center justify-center rounded-full border-2 border-dashed bg-card text-sm font-black shadow-[0_2px_12px_rgba(0,0,0,0.3)] ${
                        isLast
                          ? "border-red-400/60 text-red-200"
                          : "border-amber-200/60 text-amber-200"
                      }`}
                    >
                      {index + 1}
                    </div>

                    {/* Kartu langkah dengan ikon */}
                    <div
                      className={`relative flex flex-1 items-center gap-3 rounded-2xl border border-dashed bg-card/70 p-3.5 backdrop-blur-sm shadow-xs transition-all duration-300 hover:shadow-md sm:p-4 ${
                        isLast
                          ? "border-red-400/50 hover:border-red-400/70"
                          : "border-amber-300/40 hover:border-amber-300/60"
                      }`}
                    >
                      <div
                        aria-hidden
                        className={`flex size-9 shrink-0 items-center justify-center rounded-lg ${
                          isLast
                            ? "bg-red-500/15 text-red-200"
                            : "bg-amber-500/15 text-amber-200"
                        }`}
                      >
                        <Icon className="size-[18px]" />
                      </div>

                      <div className="flex min-h-[68px] min-w-0 flex-col justify-center">
                        <h3 className="text-sm font-semibold text-white sm:text-base">
                          {step.title}
                        </h3>
                        <p className="mt-1 text-[13px] leading-relaxed text-amber-100/80">
                          {step.description}
                        </p>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ol>
          </div>
        </div>
      </section>

      {/* 4. Section Katalog Produk */}
      <section id="katalog" className="py-12 sm:py-16 scroll-mt-20">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          {/* Header Katalog */}
          <div className="flex flex-col items-center text-center gap-4 mb-8">
            <div>
              <div className="inline-flex items-center justify-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-amber-200 mb-1">
                <ShoppingBag className="size-3.5" />
                <span>Varian Produk</span>
              </div>
              <h2 className="text-2xl font-bold tracking-tight sm:text-3xl text-amber-200">
                Jelajahi Produk Kami
              </h2>
              <p className="mt-1 text-sm text-white">
                Pilih varian produk yang Anda inginkan dan langsung masukkan ke
                keranjang.
              </p>
            </div>

            {/* Statistik Produk */}
            {showFilters ? (
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <Badge variant="outline" className="px-2.5 py-1 text-xs">
                  {visibleItems.length} Varian Ditampilkan
                </Badge>
                {totalCatalogItems !== visibleItems.length ? (
                  <button
                    type="button"
                    onClick={() => {
                      setQuery("");
                      setCategory(null);
                      setInStockOnly(false);
                      setSortBy("default");
                    }}
                    className="inline-flex items-center gap-1 text-primary hover:underline"
                  >
                    <RotateCcw className="size-3" />
                    Reset Filter
                  </button>
                ) : null}
              </div>
            ) : null}
          </div>

          {/* Filter Bar: Pencarian + Kategori + Urutan */}
          {showFilters ? (
            <div className="flex flex-col gap-4 mb-8 rounded-2xl border bg-card/60 p-4 sm:p-5 backdrop-blur-sm shadow-xs">
              <div className="flex flex-col sm:flex-row gap-3">
                {/* Input Cari */}
                <div className="relative flex-1">
                  <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" />
                  <Input
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Cari produk atau varian..."
                    aria-label="Cari produk"
                    className="pl-10 pr-9 min-h-11 rounded-xl bg-background"
                  />
                  {query ? (
                    <button
                      type="button"
                      onClick={() => setQuery("")}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-muted-foreground hover:text-foreground"
                      aria-label="Bersihkan pencarian"
                    >
                      ✕
                    </button>
                  ) : null}
                </div>

                {/* Sort Dropdown */}
                <select
                  value={sortBy}
                  onChange={(e) =>
                    setSortBy(
                      e.target.value as
                        "default" | "price-asc" | "price-desc" | "name-asc"
                    )
                  }
                  className="h-11 rounded-xl border border-input bg-background px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                  aria-label="Urutkan produk"
                >
                  <option value="default">Urutan: Rekomendasi</option>
                  <option value="price-asc">
                    Harga: Terendah ke Tertinggi
                  </option>
                  <option value="price-desc">
                    Harga: Tertinggi ke Terendah
                  </option>
                  <option value="name-asc">Nama: A ke Z</option>
                </select>

                {/* Toggle Hanya Stok Tersedia */}
                <button
                  type="button"
                  onClick={() => setInStockOnly((prev) => !prev)}
                  className={`h-11 px-4 rounded-xl border text-sm font-medium transition-colors flex items-center gap-2 whitespace-nowrap ${
                    inStockOnly
                      ? "border-emerald-500 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                      : "border-input bg-background text-muted-foreground hover:text-foreground"
                  }`}
                >
                  <span
                    className={`size-2 rounded-full ${inStockOnly ? "bg-emerald-500" : "bg-muted-foreground"}`}
                  />
                  Hanya Stok Tersedia
                </button>
              </div>

              {/* Kategori Pills */}
              <div className="flex items-center gap-2 overflow-x-auto pb-1 pt-1 no-scrollbar">
                <button
                  type="button"
                  onClick={() => setCategory(null)}
                  className={`inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-xs sm:text-sm font-medium transition-all shrink-0 ${
                    category === null
                      ? "bg-primary text-primary-foreground shadow-xs"
                      : "border border-border/80 bg-background text-muted-foreground hover:text-foreground hover:border-foreground/30"
                  }`}
                >
                  <span>Semua</span>
                  <span
                    className={`rounded-full px-1.5 py-0.2 text-[10px] ${
                      category === null
                        ? "bg-primary-foreground/20 text-primary-foreground"
                        : "bg-muted text-muted-foreground"
                    }`}
                  >
                    {totalCatalogItems}
                  </span>
                </button>

                {categories.map((name) => {
                  const isSelected = category === name;
                  const count = categoryCounts[name] ?? 0;
                  return (
                    <button
                      key={name}
                      type="button"
                      onClick={() => setCategory(name)}
                      className={`inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-xs sm:text-sm font-medium transition-all shrink-0 ${
                        isSelected
                          ? "bg-primary text-primary-foreground shadow-xs"
                          : "border border-border/80 bg-background text-muted-foreground hover:text-foreground hover:border-foreground/30"
                      }`}
                    >
                      <span>{name}</span>
                      <span
                        className={`rounded-full px-1.5 py-0.2 text-[10px] ${
                          isSelected
                            ? "bg-primary-foreground/20 text-primary-foreground"
                            : "bg-muted text-muted-foreground"
                        }`}
                      >
                        {count}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          ) : null}

          {/* Grid Produk */}
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-5">
            {visibleItems.map(({ product, variant }) => {
              const soldOut = !variant.isAvailable;

              return (
                <Card
                  key={variant.id}
                  className={`group relative flex flex-col overflow-hidden rounded-2xl border-0 bg-white shadow-sm transition-all duration-300 ease-out ${
                    soldOut
                      ? "pointer-events-none select-none opacity-60 grayscale"
                      : "cursor-pointer hover:-translate-y-1 hover:shadow-2xl hover:shadow-amber-300/60"
                  }`}
                  aria-disabled={soldOut}
                  onClick={() =>
                    !soldOut && openProductDetail(product, variant)
                  }
                >
                  {/* Foto Produk */}
                  <div className="relative aspect-square w-full overflow-hidden bg-muted/60">
                    {product.imageUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={product.imageUrl}
                        alt={`${product.name} ${variant.name}`}
                        className="h-full w-full object-cover transition-transform duration-500 ease-out group-hover:scale-105"
                        loading="lazy"
                      />
                    ) : (
                      <div className="flex h-full w-full flex-col items-center justify-center bg-gradient-to-br from-muted/30 to-muted text-muted-foreground/50">
                        <ShoppingBag className="size-12 stroke-[1.25] text-primary/30" />
                        <span className="mt-2 text-xs font-medium text-muted-foreground/60">
                          {settings.storeName}
                        </span>
                      </div>
                    )}

                    {/* Badge Kategori */}
                    {product.categoryName ? (
                      <div className="absolute left-3 top-3">
                        <Badge
                          variant="secondary"
                          className="bg-background/85 backdrop-blur-md text-[11px] font-medium shadow-xs"
                        >
                          {product.categoryName}
                        </Badge>
                      </div>
                    ) : null}

                    {/* Status Ketersediaan: hanya tampilkan label saat habis */}
                    {soldOut ? (
                      <div className="absolute right-3 top-3">
                        <span className="inline-flex items-center rounded-full bg-rose-500/90 px-2.5 py-0.5 text-[11px] font-semibold text-white shadow-xs">
                          Habis
                        </span>
                      </div>
                    ) : null}
                  </div>

                  {/* Konten Card */}
                  <CardContent className="flex flex-1 flex-col bg-amber-200 p-4">
                    <div className="flex-1">
                      <h3 className="font-semibold text-[#991A1E] group-hover:text-[#c2262b] transition-colors line-clamp-2 break-words text-base leading-snug">
                        {product.name} {variant.name}
                      </h3>

                      {product.description ? (
                        <p className="mt-1 text-xs text-[#991A1E]/70 line-clamp-2">
                          {product.description}
                        </p>
                      ) : null}
                    </div>

                    {/* Harga & Tombol Aksi */}
                    <div className="mt-3 flex items-end justify-between">
                      <div>
                        <span className="text-[11px] text-[#991A1E]/70 block">
                          Harga
                        </span>
                        <span className="text-base font-bold text-[#991A1E]">
                          {formatRupiah(variant.sellPrice)}
                        </span>
                      </div>

                      {soldOut ? (
                        <Button
                          size="sm"
                          variant="secondary"
                          disabled
                          className="h-9 px-3 rounded-xl text-xs opacity-75"
                        >
                          Habis
                        </Button>
                      ) : (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={(e) => {
                            e.stopPropagation();
                            addToCart(product, variant, 1);
                          }}
                          className="h-9 px-3.5 rounded-full border-[#991A1E]/40 bg-transparent text-xs gap-1 font-semibold text-[#991A1E] shadow-none transition-colors hover:border-[#991A1E] hover:bg-[#991A1E] hover:text-amber-200"
                        >
                          <Plus className="size-3.5" />
                          <span>Pesan</span>
                        </Button>
                      )}
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>

          {/* Empty State */}
          {visibleItems.length === 0 ? (
            <div className="mx-auto flex max-w-md flex-col items-center justify-center rounded-2xl border border-dashed py-16 text-center">
              <div className="flex size-14 items-center justify-center rounded-full bg-muted text-muted-foreground mb-3">
                <Search className="size-6" />
              </div>
              <h3 className="font-semibold text-foreground text-lg">
                Tidak ada produk ditemukan
              </h3>
              <p className="mt-1 text-sm text-muted-foreground">
                Coba sesuaikan kata kunci pencarian atau pilih kategori yang
                lain.
              </p>
              <Button
                variant="outline"
                size="sm"
                className="mt-4 rounded-xl"
                onClick={() => {
                  setQuery("");
                  setCategory(null);
                  setInStockOnly(false);
                }}
              >
                Tampilkan Semua Produk
              </Button>
            </div>
          ) : null}

          {/* Informasi & Tombol Pemesanan Manual via WhatsApp */}
          <div className="mt-10 flex flex-col items-center gap-3 text-center">
            <p className="text-sm text-white">
              Ingin pesan manual? Anda juga bisa memesan langsung melalui
              WhatsApp di{" "}
              <span className="font-semibold text-amber-200">
                {STORE_WHATSAPP_NUMBER}
              </span>
              .
            </p>
            {waOrderLink ? (
              <Button
                asChild
                size="lg"
                className="rounded-full bg-amber-200 font-semibold text-[#991A1E] shadow-md hover:bg-amber-100"
              >
                <a href={waOrderLink} target="_blank" rel="noreferrer">
                  <MessageCircle className="size-4" />
                  Pesan Manual via WhatsApp
                </a>
              </Button>
            ) : null}
          </div>
        </div>
      </section>

      {/* 5. Section Lokasi Toko — peta lokasi saja */}
      <section id="kontak" className="scroll-mt-20 py-14 sm:py-20">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="mx-auto max-w-2xl text-center mb-8">
            <div className="inline-flex items-center justify-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-amber-200 mb-1">
              <MapPin className="size-3.5" />
              <span>Lokasi Toko</span>
            </div>
            <h2 className="text-2xl font-bold tracking-tight sm:text-3xl text-amber-200">
              Kunjungi Toko Kami
            </h2>
            <p className="mt-2 text-sm text-white">{STORE_ADDRESS}</p>
          </div>

          <div className="overflow-hidden rounded-3xl border bg-card/60 shadow-sm">
            <iframe
              title={`Lokasi ${settings.storeName || "toko"}`}
              src={`https://www.google.com/maps?q=${encodeURIComponent(
                STORE_MAP_LOCATION
              )}&output=embed`}
              className="h-[380px] w-full sm:h-[460px]"
              loading="lazy"
              referrerPolicy="no-referrer-when-downgrade"
              allowFullScreen
            />
          </div>

          <div className="mt-5 flex justify-center">
            <Button
              asChild
              size="lg"
              className="rounded-full bg-amber-200 font-semibold text-[#991A1E] shadow-md hover:bg-amber-100"
            >
              <a href={STORE_MAPS_URL} target="_blank" rel="noreferrer">
                <MapPin className="size-4" />
                Buka di Google Maps
              </a>
            </Button>
          </div>
        </div>
      </section>

      {/* 7. Bar Keranjang Melayang (Sticky Bottom Bar) */}
      {cartCount > 0 ? (
        <div className="fixed bottom-5 inset-x-4 z-40 mx-auto max-w-xl animate-in fade-in slide-in-from-bottom-4 duration-300">
          <div className="flex items-center justify-between rounded-2xl border border-white/20 bg-background/95 p-3.5 shadow-2xl backdrop-blur-md">
            <div className="flex items-center gap-3 pl-1">
              <div className="relative flex size-10 items-center justify-center rounded-xl bg-amber-200 text-[#991A1E] shadow-sm">
                <ShoppingBag className="size-5" />
                <span className="absolute -top-1.5 -right-1.5 flex size-5 items-center justify-center rounded-full bg-rose-500 text-[10px] font-bold text-white shadow-xs">
                  {cartCount}
                </span>
              </div>
              <div className="flex flex-col">
                <span className="text-xs text-muted-foreground">
                  Total Keranjang ({cartCount} item)
                </span>
                <span className="text-base font-bold text-amber-200">
                  {formatRupiah(cartTotal)}
                </span>
              </div>
            </div>

            <Button
              size="sm"
              onClick={() => setCartOpen(true)}
              className="h-10 rounded-xl bg-amber-200 px-5 font-semibold text-[#991A1E] shadow-md gap-2 hover:bg-amber-100"
            >
              <span>Lihat Keranjang</span>
              <ArrowRight className="size-4" />
            </Button>
          </div>
        </div>
      ) : null}

      {/* 8. Dialog Detail & Pilih Varian Produk */}
      <Dialog
        open={activeProduct !== null}
        onOpenChange={(o) => {
          if (!o) {
            setActiveProduct(null);
            setSelectedVariant(null);
            setModalQty(1);
          }
        }}
      >
        <DialogContent className="max-w-md sm:max-w-lg p-0 overflow-hidden rounded-2xl">
          {activeProduct ? (
            <div>
              {/* Gambar / Banner Modal */}
              <div className="relative aspect-video w-full bg-muted overflow-hidden">
                {activeProduct.imageUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={activeProduct.imageUrl}
                    alt={activeProduct.name}
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-primary/10 to-muted">
                    <ShoppingBag className="size-16 text-primary/30" />
                  </div>
                )}
                {activeProduct.categoryName ? (
                  <Badge className="absolute left-4 top-4 bg-background/90 text-foreground backdrop-blur-md">
                    {activeProduct.categoryName}
                  </Badge>
                ) : null}
              </div>

              <div className="p-6">
                <DialogHeader className="p-0 text-left">
                  <DialogTitle className="text-xl font-bold">
                    {activeProduct.name}
                  </DialogTitle>
                </DialogHeader>

                {activeProduct.description ? (
                  <p className="mt-2 text-sm text-muted-foreground leading-relaxed">
                    {activeProduct.description}
                  </p>
                ) : null}

                {/* Pemilihan Varian */}
                <div className="mt-5">
                  <label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground block mb-2">
                    Pilih Varian
                  </label>
                  <div className="flex flex-col gap-2 max-h-48 overflow-y-auto pr-1">
                    {activeProduct.variants.map((v) => {
                      const isChosen = selectedVariant?.id === v.id;
                      return (
                        <button
                          key={v.id}
                          type="button"
                          disabled={!v.isAvailable}
                          onClick={() => setSelectedVariant(v)}
                          className={`flex items-center justify-between p-3 rounded-xl border text-left transition-all ${
                            isChosen
                              ? "border-primary bg-primary/10 shadow-xs"
                              : "border-border hover:border-foreground/30 hover:bg-muted/50"
                          } ${!v.isAvailable ? "opacity-40 cursor-not-allowed" : "cursor-pointer"}`}
                        >
                          <div className="flex items-center gap-2.5">
                            <div
                              className={`size-4 rounded-full border flex items-center justify-center ${
                                isChosen
                                  ? "border-primary bg-primary text-primary-foreground"
                                  : "border-muted-foreground/40"
                              }`}
                            >
                              {isChosen ? (
                                <Check className="size-2.5 stroke-[3]" />
                              ) : null}
                            </div>
                            <span className="font-medium text-sm">
                              {v.name}
                            </span>
                          </div>

                          <div className="text-right">
                            <span className="text-sm font-bold block">
                              {formatRupiah(v.sellPrice)}
                            </span>
                            {!v.isAvailable ? (
                              <span className="text-[10px] text-rose-500 font-medium">
                                Stok Habis
                              </span>
                            ) : null}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Stepper Jumlah */}
                {selectedVariant && selectedVariant.isAvailable ? (
                  <div className="mt-5 flex items-center justify-between border-t pt-4">
                    <span className="text-sm font-medium">Jumlah Pesanan</span>
                    <div className="flex items-center gap-3">
                      <Button
                        variant="outline"
                        size="icon"
                        className="size-9 rounded-lg"
                        disabled={modalQty <= 1}
                        onClick={() => setModalQty((q) => Math.max(1, q - 1))}
                        aria-label="Kurangi jumlah"
                      >
                        <Minus className="size-3.5" />
                      </Button>
                      <span className="w-8 text-center font-bold text-sm">
                        {modalQty}
                      </span>
                      <Button
                        variant="outline"
                        size="icon"
                        className="size-9 rounded-lg"
                        disabled={modalQty >= MAX_QTY}
                        onClick={() =>
                          setModalQty((q) => Math.min(MAX_QTY, q + 1))
                        }
                        aria-label="Tambah jumlah"
                      >
                        <Plus className="size-3.5" />
                      </Button>
                    </div>
                  </div>
                ) : null}

                {/* Tombol Tambahkan */}
                <div className="mt-6 flex gap-3">
                  <Button
                    className="w-full h-12 rounded-xl font-semibold shadow-md gap-2"
                    disabled={!selectedVariant || !selectedVariant.isAvailable}
                    onClick={() => {
                      if (selectedVariant && selectedVariant.isAvailable) {
                        addToCart(activeProduct, selectedVariant, modalQty);
                      }
                    }}
                  >
                    <ShoppingCart className="size-4" />
                    <span>
                      {selectedVariant && selectedVariant.isAvailable
                        ? `Tambah ke Keranjang • ${formatRupiah(
                            selectedVariant.sellPrice * modalQty
                          )}`
                        : "Pilih Varian yang Tersedia"}
                    </span>
                  </Button>
                </div>
              </div>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>

      {/* 9. Dialog Keranjang Belanja — panel samping kanan */}
      <Dialog open={cartOpen} onOpenChange={setCartOpen}>
        <DialogContent
          side="right"
          className="max-w-md border-white/20 bg-transparent p-6 backdrop-blur-xl"
        >
          <DialogHeader className="pb-3 pr-12">
            <DialogTitle className="flex items-center gap-2 text-lg font-bold text-amber-200">
              <ShoppingCart className="size-5 text-amber-200" />
              <span>Keranjang Belanja ({cartCount})</span>
            </DialogTitle>
          </DialogHeader>

          {cart.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-12 text-center">
              <div className="flex size-16 items-center justify-center rounded-full bg-muted text-amber-200/70 mb-3">
                <ShoppingBag className="size-8" />
              </div>
              <p className="font-semibold text-foreground">Keranjang kosong</p>
              <p className="text-xs text-muted-foreground mt-1 max-w-xs">
                Belum ada produk yang ditambahkan. Silakan pilih produk dari
                katalog untuk mulai berbelanja.
              </p>
              <Button
                variant="outline"
                size="sm"
                className="mt-4 rounded-xl"
                onClick={() => setCartOpen(false)}
              >
                Mulai Belanja
              </Button>
            </div>
          ) : (
            <div className="flex flex-col gap-4">
              {/* Daftar Item Keranjang */}
              <div className="flex flex-col gap-3 max-h-[min(60vh,28rem)] overflow-y-auto pr-1">
                {cart.map((line) => (
                  <div
                    key={line.variantId}
                    className="flex items-center justify-between gap-3 p-3 rounded-xl border border-white/15 bg-card/50"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold text-foreground">
                        {line.productName}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {line.variantName} · {formatRupiah(line.price)}
                      </p>
                      <p className="text-xs font-bold text-amber-200 mt-0.5">
                        {formatRupiah(line.price * line.qty)}
                      </p>
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5">
                      <Button
                        variant="outline"
                        size="icon"
                        className="size-8 rounded-lg"
                        onClick={() => setQty(line.variantId, line.qty - 1)}
                        aria-label={`Kurangi ${line.variantName}`}
                      >
                        <Minus className="size-3" />
                      </Button>
                      <span className="w-6 text-center text-xs font-bold">
                        {line.qty}
                      </span>
                      <Button
                        variant="outline"
                        size="icon"
                        className="size-8 rounded-lg"
                        onClick={() => setQty(line.variantId, line.qty + 1)}
                        aria-label={`Tambah ${line.variantName}`}
                      >
                        <Plus className="size-3" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="size-8 rounded-lg text-muted-foreground hover:text-rose-500"
                        onClick={() => removeFromCart(line.variantId)}
                        aria-label={`Hapus ${line.variantName}`}
                      >
                        <Trash2 className="size-3.5" />
                      </Button>
                    </div>
                  </div>
                ))}
              </div>

              {/* Rincian Total */}
              <div className="border-t pt-3 flex flex-col gap-2">
                <div className="flex items-center justify-between text-sm">
                  <span className="text-muted-foreground">Total Item</span>
                  <span className="font-medium">{cartCount} barang</span>
                </div>
                <div className="flex items-center justify-between text-base font-bold">
                  <span>Subtotal Belanja</span>
                  <span className="text-amber-200">
                    {formatRupiah(cartTotal)}
                  </span>
                </div>
                <p className="text-xs text-white/60">
                  Belum termasuk ongkir. Ongkir dihitung otomatis saat Anda
                  memilih titik pengiriman.
                </p>
              </div>

              {/* Tombol Lanjut Checkout */}
              <Button
                className="min-h-12 w-full rounded-xl bg-amber-200 font-semibold text-[#991A1E] shadow-md gap-2 hover:bg-amber-100"
                onClick={() => {
                  setCartOpen(false);
                  setCheckoutOpen(true);
                }}
              >
                <span>Lanjut ke Data Pemesanan</span>
                <ArrowRight className="size-4" />
              </Button>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* 10. Dialog Checkout Data Diri */}
      <CheckoutDialog
        open={checkoutOpen}
        onOpenChange={setCheckoutOpen}
        cart={cart}
        total={cartTotal}
        storeLocation={{
          lat: settings.storeLatitude,
          lng: settings.storeLongitude,
        }}
        onOrdered={handleOrdered}
      />

      {/* 11. Footer Halaman Publik */}
      <footer className="mt-auto border-t bg-transparent py-10 text-sm">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="grid grid-cols-1 md:grid-cols-4 gap-8">
            {/* Kolom 1: Profil Toko */}
            <div className="md:col-span-2">
              <div className="flex items-center gap-2">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src="/logo-dnae.png"
                  alt="dnaé gabin bar"
                  className="size-8 object-contain drop-shadow-[0_0_4px_rgba(250,204,21,0.6)]"
                />
                <div className="flex flex-col">
                  <span className="font-bold text-base text-amber-200">
                    dnaé gabin bar
                  </span>
                  <span className="text-xs text-muted-foreground">
                    by DNA Company
                  </span>
                </div>
              </div>
              <p className="mt-2 text-xs text-muted-foreground max-w-sm leading-relaxed">
                Perpaduan gabin renyah dan ice cream creamy dalam satu gigitan.
                Yuk, temukan rasa favoritmu!
              </p>
              <div className="mt-4 flex flex-col gap-1 text-xs text-muted-foreground">
                <span>{STORE_ADDRESS}</span>
                <span>{STORE_WHATSAPP_NUMBER}</span>
              </div>
            </div>

            {/* Kolom 2: Tautan Pintas */}
            <div>
              <h4 className="font-semibold text-amber-200 text-xs uppercase tracking-wider mb-3">
                Navigasi Cepat
              </h4>
              <ul className="space-y-2 text-xs text-muted-foreground">
                <li>
                  <a href="#cara-belanja" className="hover:text-foreground">
                    Cara Belanja
                  </a>
                </li>
                <li>
                  <a href="#katalog" className="hover:text-foreground">
                    Varian Produk
                  </a>
                </li>
                <li>
                  <a href="#kontak" className="hover:text-foreground">
                    Lokasi Toko
                  </a>
                </li>
                <li>
                  <Link href="/cek-pesanan" className="hover:text-foreground">
                    Lacak Status Pesanan
                  </Link>
                </li>
              </ul>
            </div>

            {/* Kolom 3: Layanan & Keamanan */}
            <div>
              <h4 className="font-semibold text-amber-200 text-xs uppercase tracking-wider mb-3">
                Layanan Pelanggan
              </h4>
              <p className="text-xs text-muted-foreground leading-relaxed">
                Punya pertanyaan mengenai stok atau pesanan?
              </p>
              {waOrderLink ? (
                <a
                  href={waOrderLink}
                  target="_blank"
                  rel="noreferrer"
                  className="mt-3 inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-600 dark:text-emerald-400 hover:underline"
                >
                  <MessageCircle className="size-4" />
                  Chat WhatsApp Kami
                </a>
              ) : null}

              <p className="mt-6 text-xs text-muted-foreground">
                © {new Date().getFullYear()} dnaé gabin bar. All rights
                reserved.
              </p>
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
}
