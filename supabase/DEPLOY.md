# Supabase Field Collector — Quick Deploy Checklist

> **Private owner backend only.** Never connect this Supabase project to the public `RipeCheck` consumer app or public web build. Never place a `service_role` JWT or `sb_secret_*` key in iOS, shell scripts, or git.

This checklist deploys [`supabase/migrations/001_field_collector.sql`](migrations/001_field_collector.sql) to your Supabase Free project and connects `RipeCheckFieldCollector` on iPhone.

## 1. Link Project & Push Migration (3 Commands)

Install the Supabase CLI once if needed (`brew install supabase/tap/supabase`), then run from the repository root:

```bash
supabase login
supabase link --project-ref <YOUR_PROJECT_REF>
supabase db push
```

`<YOUR_PROJECT_REF>` is the 20-character reference in your dashboard URL (`https://supabase.com/dashboard/project/<YOUR_PROJECT_REF>`).

What `001_field_collector.sql` creates and enforces:
- Tables `public.field_fruits` and append-only `public.field_captures` with strict owner-only RLS (`auth.uid() = owner_id`) and default `TRUNCATE` / `DELETE` grants revoked
- Private bucket `field-captures` (`public = false`, `image/jpeg` only, 20 MiB max, `SELECT` / `INSERT` owner-path RLS only, no overwrites, no signed URLs, zero `anon` access)

## 2. Lock Down Auth & Create Single Owner Account

In the **Supabase Dashboard** for your project:

1. **Disable public signups:** go to **Authentication -> Sign In / Providers -> Email** (or **Authentication -> Settings**), turn **Allow new users to sign up** **OFF**, and save.
2. **Create your single owner account:** go to **Authentication -> Users -> Add user -> Create new user**, enter your email and a strong password, check **Auto Confirm User**, and click **Create user**.
3. **Copy your Project URL & Publishable Key:** go to **Project Settings -> API** (or **Data API** / **API Keys**) and copy:
   - **Project URL:** `https://<YOUR_PROJECT_REF>.supabase.co`
   - **Publishable key** (`sb_publishable_...` or legacy `anon` public key — **never** `sb_secret_...` or `service_role`)

## 3. Mint Owner Session JWT (RLS-Authenticated)

`RipeCheckFieldCollector` requires **both** the **Publishable Key** and an authenticated **Owner Session JWT** (with your user UUID `sub` claim) so every upload and query runs strictly under owner RLS:

```bash
read -r -p "Owner email: " OWNER_EMAIL
read -r -s -p "Owner password: " OWNER_PASSWORD; echo
curl -sS "https://<YOUR_PROJECT_REF>.supabase.co/auth/v1/token?grant_type=password" \
  -H "apikey: <YOUR_PUBLISHABLE_KEY>" \
  -H "Content-Type: application/json" \
  -d "{\"email\":\"${OWNER_EMAIL}\",\"password\":\"${OWNER_PASSWORD}\"}" \
  | python3 -c 'import json, sys; d = json.load(sys.stdin); print("owner_id:", d.get("user", {}).get("id")); print("access_token:", d.get("access_token"))'
unset OWNER_PASSWORD
```

## 4. Configure `RipeCheckFieldCollector` on iPhone

1. Open **RipeCheck Field** (`RipeCheckFieldCollector`) on iPhone and tap the top-right **Settings** button.
2. Under **Private Owner Sync (Opt-in Only)**, toggle **Enable Private Owner Sync** ON.
3. Paste:
   - **Supabase Project URL:** `https://<YOUR_PROJECT_REF>.supabase.co`
   - **Owner Session JWT:** the `access_token` printed in Step 3
   - **Supabase Publishable Key:** `<YOUR_PUBLISHABLE_KEY>`
4. Tap **Save Sync Configuration** (stored strictly in the iPhone Keychain; sync only runs when you explicitly tap Sync in Field Collector).
5. Capture one test fruit -> assign `split_role` (`train`, `val`, or `phone_test_holdout`) -> trigger manual Sync -> confirm the row appears in **Table Editor -> `field_fruits` / `field_captures`** and the JPEG appears in **Storage -> `field-captures`**.

## 5. Pull Verified Field Captures into `ml/data/field/`

When ready to train or evaluate on Mac/PC (never commit credentials or `ml/data/`):

```bash
export SUPABASE_URL="https://<YOUR_PROJECT_REF>.supabase.co"
export SUPABASE_PUBLISHABLE_KEY="<YOUR_PUBLISHABLE_KEY>"
export SUPABASE_OWNER_JWT="<OWNER_ACCESS_TOKEN>"

cd ml
uv run ripecheck-ml datasets pull-field \
  --from-supabase \
  --out data/field/phone-collector-v1
```

(Default excludes `phone_test_holdout` to prevent test leakage; see [`supabase/README.md`](README.md) for `--include-holdout` and `--freeze-holdout`.)
