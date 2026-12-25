# RipeCheck Private Field Collector Backend (Supabase)

> **Owner-only private data collection.** This Supabase schema is **never** connected to the
> public RipeCheck web app or public consumer mode. Public builds keep `connect-src 'self'`
> and perform zero network uploads: every pixel stays on the device.

This directory contains the Postgres and Storage migration for the owner's private phone
field-collection workflow ([`docs/DATA_PROTOCOL.md`](../docs/DATA_PROTOCOL.md)). It records
per-fruit longitudinal metadata (`public.field_fruits`) and append-only phone captures
(`public.field_captures` + private bucket `field-captures`) so `ripecheck-ml datasets pull-field`
can materialize a leak-free, split-frozen manifest under `ml/data/field/` (git-ignored).

## Schema invariants

| Object | Purpose | Enforced invariants |
| --- | --- | --- |
| `public.ripeness_stage` | Exact class stage enum | `('firm', 'breaking', 'ready', 'overripe')` — matches `ml/configs/labels.toml` |
| `public.field_split_role` | Fruit-level split enum | `('unassigned', 'train', 'val', 'phone_test_holdout')` |
| `public.field_fruits` | One physical avocado (`fruit_id` UUID, `session_id`, `cultivar`, `split_role`, `frozen_at`, `source_context`, `ready_date`, `ready_end_date`, `cut_check_stage`, `cut_check_date`, `firmness_n`, `notes`) | Broad default grants revoked first (`REVOKE ALL ... FROM PUBLIC, anon, authenticated`), granting only `SELECT, INSERT, UPDATE` to `authenticated` (no `DELETE`, no `TRUNCATE` outside RLS). Must be inserted as `'unassigned'` with `frozen_at IS NULL`; trigger enforces one-way `split_role` assignment before the first capture, rejects reassignment, rejects identity edits (`fruit_id`, `fruit_code`, `owner_id`, `session_id`, `cultivar`, `created_at`), and blocks all writes once `frozen_at IS NOT NULL` |
| `public.field_captures` | Append-only capture rows (`capture_id` UUID, `fruit_id`, `captured_at`, `utc_offset_min`, `storage_path`, `image_sha256`, `image_width`/`height`, `crop_x`/`y`/`size`, `exif_orientation`, `exposure_s`, `iso`, `wb_mode`, `wb_red`/`green`/`blue`, `device_model`, `perceived_firmness`, `model_id`, `model_version`, `status`, `predicted_stage`, `predicted_probs`, `app_mode`) | Strictly append-only (`REVOKE ALL ... FROM PUBLIC, anon, authenticated`, then `GRANT SELECT, INSERT` only — no `UPDATE`, `DELETE`, or `TRUNCATE`; trigger also rejects `UPDATE`/`DELETE`). Exact `status` (`'unavailable' \| 'error' \| 'uncertain' \| 'estimate'`): `unavailable`/`error` require `predicted_stage IS NULL AND predicted_probs IS NULL`; `uncertain` requires `predicted_stage IS NULL` (probabilities allowed, never treated as a covered class); `estimate` requires both non-null. `storage_path` must equal `<owner_uuid>/<fruit_uuid>/<capture_uuid>.jpg`, 64-char lowercase `image_sha256` `UNIQUE`, in-bounds crop check, `app_mode` in `('local', 'evaluation')` (no simulation), rejects captures on `'unassigned'` or frozen fruits |
| `storage.buckets` (`field-captures`) | Private JPEG object store | `public = false`, `image/jpeg` only, 20 MiB limit; `SELECT`/`INSERT` RLS policies strictly restricted to authenticated owner paths `<owner_uuid>/<fruit_uuid>/<capture_uuid>.jpg` (with `SELECT` bound to an existing owned `field_captures` row and `INSERT` bound to an owned non-frozen assigned fruit with no existing capture at that path). Restrictive policies explicitly prohibit overwrite/`UPDATE` (including `x-upsert`), `DELETE`, and all `anon` access. Signed URLs are disabled/unused at both bucket and API level |

## Owner lifecycle (capture & freeze workflow)

1. **Create fruit** in `public.field_fruits` with `split_role = 'unassigned'`, `frozen_at = NULL`,
   and an immutable `session_id`.
2. **Assign `split_role` once** (`'train'`, `'val'`, or `'phone_test_holdout'`) **before** taking
   the first capture. Once set, `split_role` cannot be reassigned.
3. **Upload capture JPEG** to private bucket `field-captures` at
   `<owner_uuid>/<fruit_uuid>/<capture_uuid>.jpg` (no `x-upsert` overwrite), then insert the matching
   append-only row into `public.field_captures` (with exact `image_sha256`, `utc_offset_min`,
   in-bounds crop, exact `status` in `'unavailable' | 'error' | 'uncertain' | 'estimate'`, and
   `app_mode` in `'local' | 'evaluation'`).
4. **Record retrospective ground truth** after observing the fruit: update `ready_date`,
   `ready_end_date`, `cut_check_stage`, `cut_check_date`, `cut_check_notes`, and `firmness_n`
   while `frozen_at IS NULL`.
5. **Freeze the fruit** by setting `frozen_at = now()`. From that point onward, both
   `public.field_fruits` and `public.field_captures` reject all further edits, deletes, and late
   captures for that fruit.

## Security checklist

1. **Disable public signups** in Supabase Dashboard → *Authentication → Providers → Email* and
   create only your single owner account.
2. **Apply the migration** using the Supabase CLI or SQL Editor:

   ```bash
   supabase db push
   # or apply supabase/migrations/001_field_collector.sql directly in SQL Editor
   ```

3. **Never use service-role or secret keys** in mobile apps, scripts, or CI. Authenticate
   exclusively over **HTTPS** (non-localhost `http://` is rejected) using BOTH the project's
   **publishable/anon key** (`SUPABASE_PUBLISHABLE_KEY` or `SUPABASE_ANON_KEY`) AND the **owner
   user JWT** (`SUPABASE_OWNER_JWT` or `SUPABASE_ACCESS_TOKEN`) so every read and write executes
   strictly under owner RLS. `pull-field` explicitly rejects `sb_secret_` keys and any JWT whose
   decoded payload carries `role == "service_role"`.
4. **Signed URLs are disabled/unused at both bucket and API level** for `field-captures`. Never
   mint or accept `/storage/v1/object/sign/...` URLs; download objects directly via authenticated
   `GET /storage/v1/object/field-captures/<storage_path>` using the owner JWT.
5. **No `TRUNCATE` or `DELETE` grants for `authenticated`:** the migration revokes all default
   grants (`PUBLIC`, `anon`, `authenticated`) first so inherited `TRUNCATE` outside RLS is eliminated.

## Pulling data into `ml/data/field/`

Never commit credentials or `.env*` files. Export the publishable/anon key and owner user JWT in
your shell only when running `pull-field`:

```bash
export SUPABASE_URL="https://<project-ref>.supabase.co"
export SUPABASE_PUBLISHABLE_KEY="<supabase-publishable-or-anon-key>"
export SUPABASE_OWNER_JWT="<owner-user-jwt>"

cd ml
# Default: exports train/val only (phone_test_holdout excluded to prevent test leakage,
# while still pre-indexing all holdout fruits/sessions/samples/image_sha256 digests)
uv run ripecheck-ml datasets pull-field \
  --from-supabase \
  --out data/field/phone-collector-v1

# Explicit opt-in when exporting already-frozen phone_test_holdout rows (frozen_at IS NOT NULL)
uv run ripecheck-ml datasets pull-field \
  --from-supabase \
  --include-holdout \
  --out data/field/phone-collector-v1

# Explicit snapshot pin when freezing holdout locally into split_freeze.json
uv run ripecheck-ml datasets pull-field \
  --from-supabase \
  --freeze-holdout \
  --out data/field/phone-collector-v1
```

Or import from a local offline field bundle directory (JSONL + photos):

```bash
cd ml
uv run ripecheck-ml datasets pull-field \
  --bundle /path/to/field-export-bundle \
  --out data/field/phone-collector-v1
```

All downloaded photos, manifests, `quarantine.jsonl`, and `split_freeze.json` live under
`ml/data/` (git-ignored).
