-- Sub-PRD 5.2: Device token management (FCM) untuk mobile companion.
-- Token perangkat unik global; user hanya boleh mengelola token miliknya.
-- Reassign token antar user (ganti akun di perangkat sama) dilakukan server
-- lewat service role setelah verifikasi Bearer token.

CREATE TABLE public.device_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles (id) ON DELETE CASCADE,
  fcm_token text NOT NULL UNIQUE,
  platform text NOT NULL CHECK (platform IN ('android', 'ios')),
  device_name text,
  is_active boolean NOT NULL DEFAULT true,
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_device_tokens_user_active
  ON public.device_tokens (user_id) WHERE is_active;

CREATE TRIGGER trg_device_tokens_updated_at
  BEFORE UPDATE ON public.device_tokens
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

ALTER TABLE public.device_tokens ENABLE ROW LEVEL SECURITY;

CREATE POLICY device_tokens_select_own
  ON public.device_tokens FOR SELECT TO authenticated
  USING (auth.uid() = user_id);
CREATE POLICY device_tokens_insert_own
  ON public.device_tokens FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = user_id);
CREATE POLICY device_tokens_update_own
  ON public.device_tokens FOR UPDATE TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);
CREATE POLICY device_tokens_delete_own
  ON public.device_tokens FOR DELETE TO authenticated
  USING (auth.uid() = user_id);
