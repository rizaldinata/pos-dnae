# PRD: Widget Home Stok Varian — Aplikasi Mobile Flutter POS DNAE

- **Versi:** 1.0
- **Tanggal:** 25 Desember 2026
- **Status:** Siap diimplementasikan
- **Target:** Aplikasi Flutter (widget home Android)
- **Backend:** `pos-dnae` (Next.js + Supabase)
- **Perubahan:** Widget home hanya menampilkan stok seluruh varian produk; info stok kritis dan pesanan masuk dihapus dari widget.

---

## 1. Ringkasan

Widget home Android saat ini menampilkan informasi **stok kritis** dan **pesanan
masuk**. Mulai versi ini, widget diganti menjadi **daftar stok semua varian
produk**, dengan nama varian, jumlah stok, dan warna status (normal / menipis /
habis). Informasi stok kritis dan pesanan masuk tidak lagi ditampilkan di widget.

Backend sudah menyediakan endpoint khusus widget. Endpoint dashboard yang lama
tetap ada dan tidak berubah, jadi layar dashboard di aplikasi tidak perlu ikut
diubah.

---

## 2. Tujuan

1. Widget home menampilkan stok per varian produk secara akurat.
2. Status menipis/habis mudah dikenali lewat warna.
3. Widget tetap bisa menampilkan data terakhir saat jaringan bermasalah.
4. Tidak mengganggu fitur dashboard, autentikasi, dan notifikasi yang sudah ada.

---

## 3. Ruang Lingkup

### Termasuk

- Integrasi endpoint `GET /api/mobile/widget/stock`.
- Render daftar varian: nama, stok, warna status, dan waktu update.
- State loading, kosong, error, dan offline (memakai cache lokal).
- Refresh data saat widget diperbarui / aplikasi dibuka.

### Di luar lingkup

- Perubahan layar dashboard mobile (tetap memakai `GET /api/mobile/dashboard-summary`).
- Perubahan alur login/refresh (tetap memakai endpoint auth mobile yang sudah ada).
- Perubahan notifikasi push (order baru / stok kritis tetap seperti sekarang).
- Perubahan backend lain selain endpoint widget di atas.
- Aplikasi iOS (fitur ini untuk widget home Android).

---

## 4. Kontrak API

### `GET /api/mobile/widget/stock`

| Item         | Keterangan                                          |
| ------------ | --------------------------------------------------- |
| Method       | `GET`                                               |
| Auth         | `Authorization: Bearer <access_token>`              |
| Permission   | `stock.manage`                                      |
| Paginasi     | Tidak ada — semua varian dikirim sekaligus          |
| Cache        | `Cache-Control: no-store` (cache dikelola aplikasi) |
| Content-Type | `application/json`                                  |

### Contoh respons `200`

```json
{
  "updated_at": "2026-12-25T08:00:00.000Z",
  "total": 4,
  "items": [
    {
      "id": "variant-uuid",
      "product_id": "product-uuid",
      "product_name": "Beras",
      "variant_name": "5 kg",
      "name": "Beras - 5 kg",
      "sku": "BRS-5",
      "stock": 1,
      "min_stock": 3,
      "status": "menipis",
      "track_stock": true
    }
  ]
}
```

### Arti field

| Field          | Tipe            | Keterangan                                                            |
| -------------- | --------------- | --------------------------------------------------------------------- |
| `updated_at`   | string ISO-8601 | Waktu data dibuat server. Tampilkan sebagai "Diperbarui HH:mm".       |
| `total`        | number          | Jumlah seluruh item pada `items`.                                     |
| `id`           | string          | ID varian (`stock_overview.variant_id`).                              |
| `product_id`   | string          | ID produk induk.                                                      |
| `product_name` | string          | Nama produk.                                                          |
| `variant_name` | string          | Nama varian; bisa string kosong.                                      |
| `name`         | string          | Nama siap tampil: `product_name` + `" - "` + `variant_name` bila ada. |
| `sku`          | string          | SKU varian.                                                           |
| `stock`        | number          | Stok saat ini. Untuk bundle, ini stok efektif komponen.               |
| `min_stock`    | number          | Batas minimum stok.                                                   |
| `status`       | string \| null  | `normal`, `menipis`, `habis`, atau `null` bila stok tidak dilacak.    |
| `track_stock`  | boolean         | `false` berarti stok varian tidak dilacak.                            |

Catatan:

- Semua varian produk aktif dikirim, termasuk varian dengan `track_stock = false`.
- Jangan menghitung ulang status di aplikasi; pakai `status` dari server.
- Nilai `stock` dan `min_stock` sudah berupa number (bukan string).
- Jika `status = null`, item **tidak boleh** diwarnai menipis/habis.

### Error

| Status | Penyebab                        | Perilaku aplikasi                                                         |
| ------ | ------------------------------- | ------------------------------------------------------------------------- |
| `401`  | Token tidak ada / kedaluwarsa   | Coba refresh token; jika gagal, tampilkan "Sesi berakhir, buka aplikasi". |
| `403`  | User tidak punya `stock.manage` | Tampilkan "Akun tidak memiliki akses ke widget stok".                     |
| `500`  | Error server                    | Tampilkan error + tombol coba lagi, tetap pakai cache terakhir.           |

Format error: `{ "message": "pesan aman untuk klien", "code": "KODE" }`.

---

## 5. Aturan Tampilan Widget

- **Judul:** "Stok Produk".
- **Waktu update:** tampilkan `updated_at` dalam zona waktu perangkat, mis.
  "Diperbarui 15:00".
- **Satu item:** `name` di kiri, `stock` di kanan.
- **Warna status** (agar mudah dipindai):
  - `normal` → netral / hijau.
  - `menipis` → kuning/oranye.
  - `habis` → merah.
  - `null` → abu-abu netral (varian tidak dilacak).
- **Scroll:** daftar bisa digeser jika melebihi ruang widget. Backend mengirim
  semua varian; aplikasi yang mengatur jumlah baris yang terlihat.
- **Loading:** tampilkan placeholder/skeleton.
- **Kosong:** "Belum ada produk".
- **Error/offline:** tampilkan data cache terakhir + label "Data terakhir
  Diperbarui HH:mm", dengan tombol/kegiatan refresh bila memungkinkan.
- **Tap item atau widget:** buka aplikasi (mis. ke halaman stok) bila fitur itu
  tersedia; tidak wajib untuk versi ini.

---

## 6. Alur Data di Aplikasi

1. User login lewat `POST /api/mobile/auth/login`; simpan `access_token`,
   `refresh_token`, dan `expires_at` secara aman (mis. secure storage).
2. Widget memanggil `GET /api/mobile/widget/stock` dengan Bearer token.
3. Jika `401`, panggil `POST /api/mobile/auth/refresh` dengan `refresh_token`.
   Token hasil refresh wajib disimpan karena token lama tidak berlaku lagi.
4. Setelah sukses, simpan respons ke cache lokal (JSON + timestamp) agar bisa
   ditampilkan saat offline.
5. Render daftar varian ke widget.
6. Pemicu refresh yang disarankan:
   - saat widget diperbarui (periodik, mis. WorkManager minimal 15 menit),
   - saat aplikasi dibuka/di-resume,
   - saat user menekan tombol refresh (jika ada).

Catatan: endpoint memakai `no-store`, jadi cache offline sepenuhnya tanggung
jawab aplikasi. Jangan menampilkan data cache sebagai data real-time tanpa label
waktu update.

---

## 7. Contoh Model Dart

```dart
class StockWidgetItem {
  final String id;
  final String productName;
  final String variantName;
  final String name;
  final String sku;
  final num stock;
  final num minStock;
  final String? status; // normal | menipis | habis | null
  final bool trackStock;

  StockWidgetItem({
    required this.id,
    required this.productName,
    required this.variantName,
    required this.name,
    required this.sku,
    required this.stock,
    required this.minStock,
    required this.status,
    required this.trackStock,
  });

  factory StockWidgetItem.fromJson(Map<String, dynamic> json) {
    return StockWidgetItem(
      id: json['id'] as String,
      productName: json['product_name'] as String,
      variantName: json['variant_name'] as String? ?? '',
      name: json['name'] as String,
      sku: json['sku'] as String? ?? '',
      stock: json['stock'] as num? ?? 0,
      minStock: json['min_stock'] as num? ?? 0,
      status: json['status'] as String?,
      trackStock: json['track_stock'] as bool? ?? true,
    );
  }
}
```

---

## 8. Acceptance Criteria

1. Widget home **tidak lagi** menampilkan stok kritis dan pesanan masuk.
2. Widget menampilkan seluruh varian dari `items` (bisa di-scroll).
3. Setiap item menampilkan nama varian/produk dan jumlah stok yang benar.
4. Warna berubah sesuai `status`: menipis dan habis berbeda dari normal;
   `null` tidak diwarnai sebagai peringatan.
5. Waktu update dari `updated_at` ditampilkan.
6. Saat `401`, refresh token dicoba; bila gagal, muncul pesan sesi berakhir.
7. Saat `403`, muncul pesan akses ditolak.
8. Saat offline/error, data cache terakhir tetap tampil dengan label waktu.
9. Tidak ada lagi pemanggilan `GET /api/mobile/dashboard-summary` untuk
   kebutuhan stok di widget.
10. Token tidak pernah ditulis ke log.

---

## 9. Catatan Teknis

- Widget home Android dirender native (Glance/RemoteViews). Di Flutter biasanya
  memakai paket `home_widget` atau platform channel, dengan pengambilan data di
  background isolate/WorkManager. Detail implementasi diserahkan ke tim FE.
- Simpan token di secure storage (`flutter_secure_storage`), bukan SharedPreferences biasa.
- Respons bisa cukup besar jika produk banyak; parsing sebaiknya tidak di main
  isolate dan hasilnya di-cache.
- Permission `stock.manage` dimiliki Owner, Admin, dan Manajer. Role Kasir akan
  mendapat `403`. Jika widget perlu diakses Kasir, ajukan perubahan permission
  ke tim backend.

---

## 10. Pertanyaan Terbuka

1. Apakah widget harus bisa dilihat role Kasir? (saat ini butuh `stock.manage`)
2. Berapa baris yang ditampilkan langsung di widget sebelum user membuka aplikasi?
3. Apakah perlu menampilkan satuan (pcs/kg/liter)? Saat ini API hanya mengirim angka stok.
4. Interval refresh widget yang diinginkan (mis. 15 atau 30 menit)?

---

## 11. Referensi Backend

- Route: `src/app/api/mobile/widget/stock/route.ts`
- Use case: `src/modules/mobile/application/use-cases/get-mobile-stock-widget.use-case.ts`
- Repository: `src/modules/mobile/infrastructure/supabase-mobile-stock-widget.repository.ts`
- Dokumen kontrak internal: `docs/prd/fase-5/5.8-mobile-stock-widget.md`
