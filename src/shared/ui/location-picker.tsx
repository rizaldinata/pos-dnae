"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Loader2, LocateFixed, MapPin, Minus, Plus } from "lucide-react";
import { cn } from "@/shared/lib/utils";

export interface LatLng {
  lat: number;
  lng: number;
}

interface LocationPickerProps {
  value: LatLng | null;
  onChange: (value: LatLng) => void;
  /** Titik awal peta ketika belum ada nilai. */
  defaultCenter?: LatLng;
  /** `storefront` mengikuti tema gelap-emas halaman publik. */
  variant?: "storefront" | "default";
  /** Minta lokasi perangkat otomatis saat komponen pertama tampil. */
  autoLocate?: boolean;
  className?: string;
}

const TILE_SIZE = 256;
// Titik awal peta: area toko di Sooko, Mojokerto.
const FALLBACK_CENTER: LatLng = { lat: -7.4879328, lng: 112.4348182 };
const MIN_ZOOM = 4;
const MAX_ZOOM = 19;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function normalize(point: LatLng): LatLng {
  return {
    lat: clamp(point.lat, -85.05112878, 85.05112878),
    lng: ((((point.lng + 180) % 360) + 360) % 360) - 180,
  };
}

/** Proyeksi Web Mercator: koordinat lat/lng -> piksel dunia pada zoom tertentu. */
function project(point: LatLng, zoom: number): { x: number; y: number } {
  const scale = TILE_SIZE * 2 ** zoom;
  const sinLat = Math.sin((point.lat * Math.PI) / 180);
  return {
    x: ((point.lng + 180) / 360) * scale,
    y: (0.5 - Math.log((1 + sinLat) / (1 - sinLat)) / (4 * Math.PI)) * scale,
  };
}

/** Kebalikan proyeksi Web Mercator: piksel dunia -> koordinat lat/lng. */
function unproject(x: number, y: number, zoom: number): LatLng {
  const scale = TILE_SIZE * 2 ** zoom;
  const lng = (x / scale) * 360 - 180;
  const n = Math.PI - (2 * Math.PI * y) / scale;
  const lat = (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
  return normalize({ lat, lng });
}

interface DragState {
  pointerId: number;
  startX: number;
  startY: number;
  centerWorld: { x: number; y: number };
  moved: boolean;
}

/**
 * Pemilih titik lokasi berbasis peta OpenStreetMap. Pengguna dapat menggeser
 * peta, mengetuk titik tujuan, atau memakai lokasi perangkat saat ini — tanpa
 * perlu mengetik alamat.
 */
export function LocationPicker({
  value,
  onChange,
  defaultCenter,
  variant = "storefront",
  autoLocate = false,
  className,
}: LocationPickerProps) {
  const storefront = variant === "storefront";
  const [center, setCenter] = useState<LatLng>(
    value ?? defaultCenter ?? FALLBACK_CENTER
  );
  const [zoom, setZoom] = useState<number>(value ? 17 : 15);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [locating, setLocating] = useState(false);
  const [locationError, setLocationError] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<DragState | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const updateSize = () =>
      setSize({ width: el.clientWidth, height: el.clientHeight });
    updateSize();
    const observer = new ResizeObserver(updateSize);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const handleWheel = (event: WheelEvent) => {
      event.preventDefault();
      setZoom((current) =>
        clamp(current + (event.deltaY < 0 ? 1 : -1), MIN_ZOOM, MAX_ZOOM)
      );
    };
    el.addEventListener("wheel", handleWheel, { passive: false });
    return () => el.removeEventListener("wheel", handleWheel);
  }, []);

  const locateUser = useCallback(
    (auto: boolean) => {
      if (!window.isSecureContext) {
        setLocationError(
          "Lokasi perangkat hanya bisa diakses melalui HTTPS atau localhost. Untuk sementara, ketuk peta untuk memilih titik."
        );
        return;
      }
      if (!("geolocation" in navigator)) {
        setLocationError("Browser Anda tidak mendukung penentuan lokasi.");
        return;
      }
      setLocating(true);
      setLocationError(null);
      navigator.geolocation.getCurrentPosition(
        (position) => {
          const point: LatLng = {
            lat: position.coords.latitude,
            lng: position.coords.longitude,
          };
          setCenter(point);
          setZoom(17);
          onChange(point);
          setLocating(false);
        },
        (err) => {
          setLocating(false);
          if (err.code === err.PERMISSION_DENIED) {
            setLocationError(
              auto
                ? "Akses lokasi belum diizinkan. Izinkan izin lokasi di browser (ikon kunci/info di address bar), lalu tekan Lokasi Saya — atau ketuk peta untuk memilih titik."
                : "Izin lokasi ditolak. Izinkan akses lokasi di browser, atau ketuk peta untuk memilih titik."
            );
          } else if (err.code === err.TIMEOUT) {
            setLocationError(
              "Waktu menentukan lokasi habis. Silakan ketuk peta atau coba lagi."
            );
          } else {
            setLocationError(
              "Lokasi perangkat tidak tersedia. Pastikan layanan lokasi/GPS aktif, atau ketuk peta untuk memilih titik."
            );
          }
        },
        { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 }
      );
    },
    [onChange]
  );

  // Saat pengiriman dipilih, langsung arahkan peta ke lokasi perangkat.
  const autoLocatedRef = useRef(false);
  useEffect(() => {
    if (!autoLocate || autoLocatedRef.current) return;
    autoLocatedRef.current = true;
    locateUser(true);
  }, [autoLocate, locateUser]);

  const centerWorld = useMemo(() => project(center, zoom), [center, zoom]);

  const tiles = useMemo(() => {
    if (size.width === 0 || size.height === 0) return [];
    const tileCount = 2 ** zoom;
    const topLeftX = centerWorld.x - size.width / 2;
    const topLeftY = centerWorld.y - size.height / 2;
    const startX = Math.floor(topLeftX / TILE_SIZE);
    const endX = Math.floor((topLeftX + size.width) / TILE_SIZE);
    const startY = Math.floor(topLeftY / TILE_SIZE);
    const endY = Math.floor((topLeftY + size.height) / TILE_SIZE);
    const result: Array<{
      key: string;
      left: number;
      top: number;
      url: string;
    }> = [];
    for (let tileY = startY; tileY <= endY; tileY++) {
      if (tileY < 0 || tileY >= tileCount) continue;
      for (let tileX = startX; tileX <= endX; tileX++) {
        const wrappedX = ((tileX % tileCount) + tileCount) % tileCount;
        result.push({
          key: `${zoom}-${tileX}-${tileY}`,
          left: tileX * TILE_SIZE - topLeftX,
          top: tileY * TILE_SIZE - topLeftY,
          url: `https://tile.openstreetmap.org/${zoom}/${wrappedX}/${tileY}.png`,
        });
      }
    }
    return result;
  }, [centerWorld, size, zoom]);

  const marker = useMemo(() => {
    if (!value) return null;
    const world = project(value, zoom);
    const topLeftX = centerWorld.x - size.width / 2;
    const topLeftY = centerWorld.y - size.height / 2;
    return {
      left: world.x - topLeftX,
      top: world.y - topLeftY,
    };
  }, [value, zoom, centerWorld, size]);

  function handlePointerDown(event: React.PointerEvent<HTMLDivElement>) {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    if ((event.target as HTMLElement).closest("button, a")) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      centerWorld: project(center, zoom),
      moved: false,
    };
  }

  function handlePointerMove(event: React.PointerEvent<HTMLDivElement>) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const dx = event.clientX - drag.startX;
    const dy = event.clientY - drag.startY;
    if (Math.hypot(dx, dy) > 4) drag.moved = true;
    if (!drag.moved) return;
    setCenter(
      unproject(drag.centerWorld.x - dx, drag.centerWorld.y - dy, zoom)
    );
  }

  function handlePointerUp(event: React.PointerEvent<HTMLDivElement>) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    dragRef.current = null;
    if (drag.moved) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const clickX =
      drag.centerWorld.x + (event.clientX - rect.left - rect.width / 2);
    const clickY =
      drag.centerWorld.y + (event.clientY - rect.top - rect.height / 2);
    onChange(unproject(clickX, clickY, zoom));
  }

  function handlePointerCancel(event: React.PointerEvent<HTMLDivElement>) {
    if (dragRef.current?.pointerId === event.pointerId) {
      dragRef.current = null;
    }
  }

  function changeZoom(delta: number) {
    setZoom((current) => clamp(current + delta, MIN_ZOOM, MAX_ZOOM));
  }

  const controlsClass = storefront
    ? "border-slate-300 bg-white/95 text-[#991A1E] hover:bg-amber-100"
    : "border-border bg-background/95 text-foreground hover:bg-muted";

  return (
    <div className={cn("flex flex-col gap-2", className)}>
      <div
        ref={containerRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerCancel}
        className={cn(
          "relative h-56 w-full touch-none select-none overflow-hidden rounded-xl border",
          storefront ? "border-white/20 bg-slate-200" : "border-border bg-muted"
        )}
        aria-label="Peta pemilihan titik lokasi"
      >
        {tiles.map((tile) => (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            key={tile.key}
            src={tile.url}
            alt=""
            draggable={false}
            className="pointer-events-none absolute size-64 max-w-none"
            style={{ left: tile.left, top: tile.top }}
          />
        ))}

        {marker ? (
          <div
            className="pointer-events-none absolute z-10 -translate-x-1/2 -translate-y-full drop-shadow-md"
            style={{ left: marker.left, top: marker.top }}
          >
            <MapPin
              className={cn(
                "size-9",
                storefront
                  ? "fill-amber-200 text-[#991A1E]"
                  : "fill-primary/20 text-primary"
              )}
            />
          </div>
        ) : null}

        {/* Kontrol zoom */}
        <div
          className={cn(
            "absolute right-2 top-2 z-20 flex flex-col overflow-hidden rounded-lg border shadow-md",
            storefront
              ? "border-slate-300 bg-white/95"
              : "border-border bg-background/95"
          )}
        >
          <button
            type="button"
            onClick={() => changeZoom(1)}
            aria-label="Perbesar peta"
            className={cn(
              "flex size-9 items-center justify-center transition-colors",
              controlsClass
            )}
          >
            <Plus className="size-4" />
          </button>
          <button
            type="button"
            onClick={() => changeZoom(-1)}
            aria-label="Perkecil peta"
            className={cn(
              "flex size-9 items-center justify-center border-t transition-colors",
              storefront ? "border-slate-200" : "border-border",
              controlsClass
            )}
          >
            <Minus className="size-4" />
          </button>
        </div>

        {/* Tombol lokasi perangkat saat ini */}
        <button
          type="button"
          onClick={() => locateUser(false)}
          disabled={locating}
          className={cn(
            "absolute bottom-2 left-2 z-20 inline-flex h-9 items-center gap-1.5 rounded-full border px-3 text-xs font-semibold shadow-md transition-colors disabled:opacity-70",
            controlsClass
          )}
        >
          {locating ? (
            <Loader2 className="size-4 animate-spin" aria-hidden />
          ) : (
            <LocateFixed className="size-4" aria-hidden />
          )}
          Lokasi Saya
        </button>

        <a
          href="https://www.openstreetmap.org/copyright"
          target="_blank"
          rel="noreferrer"
          className={cn(
            "absolute bottom-0 right-0 z-20 px-1.5 py-0.5 text-[10px]",
            storefront
              ? "bg-white/80 text-slate-700"
              : "bg-background/80 text-foreground"
          )}
        >
          © OpenStreetMap
        </a>
      </div>

      {value ? (
        <p
          className={cn(
            "flex items-center gap-1.5 text-xs",
            storefront ? "text-white/80" : "text-muted-foreground"
          )}
        >
          <MapPin
            className={cn(
              "size-3.5 shrink-0",
              storefront ? "text-amber-200" : "text-primary"
            )}
            aria-hidden
          />
          <span>
            Titik dipilih: {value.lat.toFixed(6)}, {value.lng.toFixed(6)}
          </span>
        </p>
      ) : (
        <p
          className={cn(
            "text-xs",
            storefront ? "text-white/70" : "text-muted-foreground"
          )}
        >
          Geser peta lalu ketuk titik tujuan untuk menandai lokasi.
        </p>
      )}

      {locationError ? (
        <p
          role="alert"
          className={cn(
            "text-xs",
            storefront ? "text-rose-200" : "text-destructive"
          )}
        >
          {locationError}
        </p>
      ) : null}
    </div>
  );
}
