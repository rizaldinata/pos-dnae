-- Ongkir pengiriman pesanan online.
--
-- Pelanggan memilih titik lokasi (lat/lng) saat memesan dengan cara kirim.
-- Server menghitung jarak garis lurus toko → titik, menentukan zona (di dalam
-- Kota Mojokerto / radius 5 km = gratis), lalu menyimpan ongkir final.
-- Kolom di bawah membekukan hasil perhitungan saat pesanan dibuat agar riwayat
-- tidak berubah ketika pengaturan toko diubah kemudian.

ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS delivery_lat double precision,
  ADD COLUMN IF NOT EXISTS delivery_lng double precision,
  ADD COLUMN IF NOT EXISTS distance_km numeric(10,3) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS shipping_cost numeric(15,2) NOT NULL DEFAULT 0;

ALTER TABLE public.orders
  ADD CONSTRAINT orders_delivery_lat_check
    CHECK (delivery_lat IS NULL OR (delivery_lat >= -90 AND delivery_lat <= 90)),
  ADD CONSTRAINT orders_delivery_lng_check
    CHECK (delivery_lng IS NULL OR (delivery_lng >= -180 AND delivery_lng <= 180)),
  ADD CONSTRAINT orders_distance_km_check
    CHECK (distance_km >= 0),
  ADD CONSTRAINT orders_shipping_cost_check
    CHECK (shipping_cost >= 0);

-- ============ FUNGSI: BUAT PESANAN (dengan ongkir) ============
-- Sama seperti versi sebelumnya, tetapi:
-- - delivery wajib menyertakan koordinat (address boleh kosong/keterangan);
-- - shipping_cost & distance_km disimpan apa adanya dari server;
-- - total = subtotal + shipping_cost.
CREATE OR REPLACE FUNCTION public.place_online_order(p_payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_name text := NULLIF(btrim(COALESCE(p_payload->>'customer_name', '')), '');
  v_phone text := NULLIF(btrim(COALESCE(p_payload->>'customer_phone', '')), '');
  v_fulfillment text := p_payload->>'fulfillment';
  v_address text := btrim(COALESCE(p_payload->>'address', ''));
  v_note text := left(btrim(COALESCE(p_payload->>'note', '')), 300);
  v_payment text := p_payload->>'payment_type';
  v_lat numeric := NULLIF(p_payload->>'delivery_lat', '')::numeric;
  v_lng numeric := NULLIF(p_payload->>'delivery_lng', '')::numeric;
  v_distance numeric := COALESCE(NULLIF(p_payload->>'distance_km', '')::numeric, 0);
  v_shipping numeric := COALESCE(NULLIF(p_payload->>'shipping_cost', '')::numeric, 0);
  v_items jsonb := COALESCE(p_payload->'items', '[]'::jsonb);
  v_order_id uuid;
  v_order_no text;
  v_created_at timestamptz;
  v_subtotal numeric(15,2) := 0;
  v_total numeric(15,2) := 0;
  v_item record;
  v_line numeric(15,2);
BEGIN
  IF v_name IS NULL OR char_length(v_name) > 100 THEN
    RAISE EXCEPTION 'INVALID_NAME';
  END IF;
  IF v_phone IS NULL OR v_phone !~ '^[0-9+() -]{8,20}$' THEN
    RAISE EXCEPTION 'INVALID_PHONE';
  END IF;
  IF v_fulfillment NOT IN ('pickup', 'delivery') THEN
    RAISE EXCEPTION 'INVALID_FULFILLMENT';
  END IF;
  IF char_length(v_address) > 300 THEN
    RAISE EXCEPTION 'INVALID_ADDRESS';
  END IF;
  IF v_fulfillment = 'delivery' THEN
    IF v_lat IS NULL OR v_lng IS NULL
       OR v_lat < -90 OR v_lat > 90
       OR v_lng < -180 OR v_lng > 180 THEN
      RAISE EXCEPTION 'INVALID_DELIVERY_LOCATION';
    END IF;
  ELSE
    -- Pickup tidak pernah berbayar ongkir.
    v_lat := NULL;
    v_lng := NULL;
    v_distance := 0;
    v_shipping := 0;
  END IF;
  IF v_distance < 0 OR v_shipping < 0 THEN
    RAISE EXCEPTION 'INVALID_SHIPPING';
  END IF;
  IF v_payment NOT IN ('cod', 'qris') THEN
    RAISE EXCEPTION 'INVALID_PAYMENT';
  END IF;
  IF jsonb_typeof(v_items) <> 'array'
     OR jsonb_array_length(v_items) < 1
     OR jsonb_array_length(v_items) > 50 THEN
    RAISE EXCEPTION 'INVALID_ITEMS';
  END IF;
  IF (SELECT count(DISTINCT (it->>'variant_id')::uuid)
      FROM jsonb_array_elements(v_items) it)
     <> jsonb_array_length(v_items) THEN
    RAISE EXCEPTION 'DUPLICATE_ITEM';
  END IF;

  v_order_id := gen_random_uuid();
  v_order_no := 'ORD-'
    || to_char(now(), 'YYYYMMDD')
    || '-'
    || lpad(public.next_number('order')::text, 4, '0');

  -- Kunci baris stok urut variant_id (anti-deadlock) sebelum validasi.
  PERFORM 1
  FROM public.stocks
  WHERE variant_id IN (
    SELECT (it->>'variant_id')::uuid FROM jsonb_array_elements(v_items) it
  )
  ORDER BY variant_id
  FOR UPDATE;

  -- Baris pesanan dibuat dulu (subtotal menyusul setelah item dihitung).
  INSERT INTO public.orders
    (id, order_no, customer_name, customer_phone, fulfillment, address, note,
     payment_type, subtotal, total, delivery_lat, delivery_lng, distance_km,
     shipping_cost)
  VALUES
    (v_order_id, v_order_no, v_name, v_phone, v_fulfillment,
     v_address, v_note, v_payment, 0, 0, v_lat, v_lng, v_distance, v_shipping)
  RETURNING created_at INTO v_created_at;

  FOR v_item IN
    SELECT
      i.variant_id,
      i.qty,
      v.sell_price,
      v.deleted_at,
      v.track_stock,
      p.is_active AS product_active,
      p.name AS product_name,
      COALESCE(NULLIF(btrim(v.variant_name), ''), p.name) AS variant_name,
      COALESCE(s.qty, 0) AS stock_qty
    FROM (
      SELECT (it->>'variant_id')::uuid AS variant_id,
             (it->>'qty')::numeric AS qty
      FROM jsonb_array_elements(v_items) it
    ) i
    JOIN public.product_variants v ON v.id = i.variant_id
    JOIN public.products p ON p.id = v.product_id
    LEFT JOIN public.stocks s ON s.variant_id = v.id
  LOOP
    IF v_item.qty IS NULL OR v_item.qty <= 0
       OR v_item.qty <> floor(v_item.qty) OR v_item.qty > 99 THEN
      RAISE EXCEPTION 'INVALID_QTY';
    END IF;
    IF v_item.deleted_at IS NOT NULL OR v_item.product_active <> TRUE THEN
      RAISE EXCEPTION 'VARIANT_INACTIVE';
    END IF;
    IF v_item.track_stock AND v_item.stock_qty < v_item.qty THEN
      RAISE EXCEPTION 'OUT_OF_STOCK';
    END IF;

    v_line := round(v_item.qty * v_item.sell_price, 2);
    v_subtotal := v_subtotal + v_line;

    IF v_item.track_stock THEN
      UPDATE public.stocks
      SET qty = qty - v_item.qty
      WHERE variant_id = v_item.variant_id;

      INSERT INTO public.stock_movements
        (variant_id, type, qty_change, balance_after, ref_type, ref_id, note)
      SELECT
        v_item.variant_id, 'online_order', -v_item.qty, s.qty,
        'order', v_order_id, 'Pesanan online ' || v_order_no
      FROM public.stocks s
      WHERE s.variant_id = v_item.variant_id;
    END IF;

    INSERT INTO public.order_items
      (order_id, variant_id, product_name, variant_name, qty, unit_price, line_total)
    VALUES
      (v_order_id, v_item.variant_id, v_item.product_name, v_item.variant_name,
       v_item.qty, v_item.sell_price, v_line);
  END LOOP;

  v_total := v_subtotal + v_shipping;

  UPDATE public.orders
  SET subtotal = v_subtotal, total = v_total
  WHERE id = v_order_id;

  RETURN jsonb_build_object(
    'id', v_order_id,
    'order_no', v_order_no,
    'subtotal', v_subtotal,
    'shipping_cost', v_shipping,
    'total', v_total,
    'created_at', v_created_at
  );
END;
$$;
REVOKE EXECUTE ON FUNCTION public.place_online_order(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.place_online_order(jsonb) TO service_role;
