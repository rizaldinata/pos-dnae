-- Sub-PRD 5.4: fondasi notifikasi push (log/dedupe + state episode stok kritis).
-- Kedua tabel hanya diakses server/service role; RLS aktif tanpa policy untuk
-- authenticated/anon.

-- State transisi stok kritis (episode) untuk dedupe
CREATE TABLE public.stock_alert_states (
  variant_id uuid PRIMARY KEY
    REFERENCES public.product_variants (id) ON DELETE CASCADE,
  is_low boolean NOT NULL DEFAULT false,
  episode integer NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TRIGGER trg_stock_alert_states_updated_at
  BEFORE UPDATE ON public.stock_alert_states
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

-- Log & dedupe event notifikasi
CREATE TABLE public.notification_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  type text NOT NULL CHECK (type IN ('order_new', 'stock_low')),
  dedupe_key text NOT NULL UNIQUE,
  ref_id text NOT NULL,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'sent', 'failed', 'skipped')),
  error text,
  sent_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_notification_logs_type_created
  ON public.notification_logs (type, created_at DESC);

-- Hanya service role (bypass RLS) yang mengakses kedua tabel ini
ALTER TABLE public.stock_alert_states ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notification_logs ENABLE ROW LEVEL SECURITY;
