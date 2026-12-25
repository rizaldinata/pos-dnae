-- Tambahkan satuan produk ke stock_overview agar notifikasi stok menipis dapat
-- menyebut satuan yang benar (pcs/kg/liter/...). Kolom baru ditambahkan di akhir
-- agar CREATE OR REPLACE VIEW tetap valid.
CREATE OR REPLACE VIEW public.stock_overview WITH (security_invoker = true) AS
SELECT
  variant_id,
  product_id,
  product_name,
  variant_name,
  sku,
  barcode,
  category_id,
  category_name,
  min_stock,
  track_stock,
  qty,
  CASE
    WHEN qty <= 0 THEN 'habis'
    WHEN qty <= min_stock THEN 'menipis'
    ELSE 'normal'
  END AS status,
  unit_name,
  unit_short_name
FROM (
  SELECT
    pv.id AS variant_id,
    p.id AS product_id,
    p.name AS product_name,
    pv.variant_name AS variant_name,
    pv.sku AS sku,
    pv.barcode AS barcode,
    p.category_id AS category_id,
    c.name AS category_name,
    pv.min_stock AS min_stock,
    pv.track_stock AS track_stock,
    CASE
      WHEN p.is_bundle THEN (
        SELECT COALESCE(MIN(FLOOR(COALESCE(cs.qty, 0) / bi.qty)), 0)
        FROM public.bundle_items bi
        LEFT JOIN public.stocks cs ON cs.variant_id = bi.component_variant_id
        WHERE bi.bundle_variant_id = pv.id
      )
      ELSE COALESCE(s.qty, 0)
    END AS qty,
    u.name AS unit_name,
    u.short_name AS unit_short_name
  FROM public.product_variants pv
  JOIN public.products p ON p.id = pv.product_id AND p.deleted_at IS NULL
  LEFT JOIN public.stocks s ON s.variant_id = pv.id
  LEFT JOIN public.categories c ON c.id = p.category_id
  LEFT JOIN public.units u ON u.id = p.unit_id
) t;

COMMENT ON VIEW public.stock_overview IS
  'Ringkasan stok per varian (normal/menipis/habis); qty bundle = stok efektif dari komponen; unit_name/unit_short_name dari satuan produk. Sumber: Sub-PRD 1.2 + 4.1.';
