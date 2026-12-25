-- RipeCheck — Private Owner Field Collector Schema (Migration 001)
--
-- PRIVACY & ARCHITECTURAL BOUNDARY:
--   This schema supports the OWNER-ONLY private field data collection workflow
--   used to build a measured phone-domain dataset (docs/DATA_PROTOCOL.md).
--   It is NEVER used by the public RipeCheck web or consumer app, which
--   remains strictly on-device and zero-upload (`connect-src 'self'`).
--
-- SECURITY & DATA INTEGRITY INVARIANTS:
--   - Exact class stage enum: ('firm', 'breaking', 'ready', 'overripe').
--   - Fruit split_role enum: ('unassigned', 'train', 'val', 'phone_test_holdout').
--   - Fruits must be inserted as 'unassigned' with frozen_at IS NULL.
--   - Triggers enforce:
--       * one-way split_role assignment before the first capture,
--       * zero reassignment once assigned,
--       * zero identity edits (fruit_id, fruit_code, owner_id, session_id, cultivar, created_at),
--       * zero captures on 'unassigned' fruits,
--       * zero writes or late capture inserts once frozen_at IS NOT NULL.
--   - public.field_captures is strictly append-only (no UPDATE, no DELETE, no simulation mode)
--     and persists exact prediction status in ('unavailable', 'error', 'uncertain', 'estimate')
--     with payload checks preventing uncertain/unavailable/error rows from carrying a covered class.
--   - Broad Supabase default grants (including TRUNCATE outside RLS) are revoked from
--     PUBLIC, anon, and authenticated first, then only minimal privileges are granted
--     (SELECT/INSERT/UPDATE on field_fruits; SELECT/INSERT on field_captures) under owner-only RLS.
--   - Private storage bucket `field-captures` (`public = false`) allows SELECT/INSERT only
--     for matching owned `<owner_uuid>/<fruit_uuid>/<capture_uuid>.jpg` paths, explicitly
--     prohibits overwrite/UPDATE and DELETE via restrictive policies, and disables/avoids
--     signed URLs at bucket and API level (authenticated owner-JWT downloads only, zero anon access).
--   - Clients and pull scripts authenticate with publishable/anon key + owner JWT only; never use
--     service-role keys or secret keys.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- 1. Domain enums
-- ---------------------------------------------------------------------------

do $$
begin
    if not exists (
        select 1 from pg_type
        where typnamespace = 'public'::regnamespace and typname = 'ripeness_stage'
    ) then
        create type public.ripeness_stage as enum ('firm', 'breaking', 'ready', 'overripe');
    end if;

    if not exists (
        select 1 from pg_type
        where typnamespace = 'public'::regnamespace and typname = 'field_split_role'
    ) then
        create type public.field_split_role as enum ('unassigned', 'train', 'val', 'phone_test_holdout');
    end if;
end
$$;

-- ---------------------------------------------------------------------------
-- 2. public.field_fruits — one physical avocado tracked across capture days
-- ---------------------------------------------------------------------------

create table if not exists public.field_fruits (
    fruit_id uuid primary key default gen_random_uuid(),
    owner_id uuid not null default auth.uid()
        references auth.users(id) on delete restrict,
    fruit_code text
        check (
            fruit_code is null
            or (
                char_length(btrim(fruit_code)) between 1 and 64
                and fruit_code ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$'
            )
        ),
    session_id text not null
        check (char_length(btrim(session_id)) between 1 and 128),
    cultivar text not null default 'hass'
        check (char_length(btrim(cultivar)) between 1 and 64),
    split_role public.field_split_role not null default 'unassigned',
    frozen_at timestamptz,
    source_context text not null default 'home'
        check (source_context in ('home', 'store', 'market', 'other')),
    perceived_firmness_initial smallint
        check (perceived_firmness_initial is null or perceived_firmness_initial between 1 and 5),
    ready_date date,
    ready_end_date date,
    cut_check_stage public.ripeness_stage,
    cut_check_date date,
    cut_check_notes text not null default '',
    firmness_n double precision
        check (firmness_n is null or firmness_n > 0),
    notes text not null default '',
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    constraint field_fruits_ready_window_check
        check (ready_end_date is null or ready_date is null or ready_end_date >= ready_date),
    constraint field_fruits_fruit_owner_unique
        unique (fruit_id, owner_id),
    constraint field_fruits_owner_code_unique
        unique (owner_id, fruit_code)
);

comment on table public.field_fruits is
    'Owner-only tracked avocados for private field collection (never exposed to public users).';
comment on column public.field_fruits.split_role is
    'Inserted as unassigned only; one-way transition to train, val, or phone_test_holdout before first capture.';
comment on column public.field_fruits.frozen_at is
    'Once non-null, the fruit is permanently immutable and rejects all updates, deletes, and late capture inserts.';
comment on column public.field_fruits.cut_check_stage is
    'Retrospective cut-check ripeness stage using exact contract classes: firm, breaking, ready, or overripe.';

create index if not exists idx_field_fruits_owner_split
    on public.field_fruits (owner_id, split_role);

create index if not exists idx_field_fruits_owner_session
    on public.field_fruits (owner_id, session_id);

-- ---------------------------------------------------------------------------
-- 3. public.field_captures — append-only phone captures tied to one fruit
-- ---------------------------------------------------------------------------

create table if not exists public.field_captures (
    capture_id uuid primary key default gen_random_uuid(),
    fruit_id uuid not null
        references public.field_fruits(fruit_id) on delete restrict,
    owner_id uuid not null default auth.uid()
        references auth.users(id) on delete restrict,
    captured_at timestamptz not null,
    utc_offset_min smallint not null
        check (utc_offset_min between -720 and 840),
    storage_path text not null,
    image_sha256 text not null
        check (image_sha256 ~ '^[a-f0-9]{64}$'),
    image_width integer not null
        check (image_width > 0),
    image_height integer not null
        check (image_height > 0),
    crop_x integer not null
        check (crop_x >= 0),
    crop_y integer not null
        check (crop_y >= 0),
    crop_size integer not null
        check (crop_size > 0),
    exif_orientation smallint not null default 1
        check (exif_orientation between 1 and 8),
    exposure_s double precision
        check (exposure_s is null or exposure_s > 0),
    iso double precision
        check (iso is null or iso > 0),
    wb_mode text
        check (wb_mode is null or wb_mode in ('auto', 'locked', 'custom', 'unknown')),
    wb_red double precision
        check (wb_red is null or wb_red > 0),
    wb_green double precision
        check (wb_green is null or wb_green > 0),
    wb_blue double precision
        check (wb_blue is null or wb_blue > 0),
    device_model text not null
        check (char_length(btrim(device_model)) between 1 and 128),
    perceived_firmness smallint
        check (perceived_firmness is null or perceived_firmness between 1 and 5),
    model_id text,
    model_version text,
    status text not null
        check (status in ('unavailable', 'error', 'uncertain', 'estimate')),
    predicted_stage public.ripeness_stage,
    predicted_probs jsonb
        check (predicted_probs is null or jsonb_typeof(predicted_probs) = 'object'),
    app_mode text not null
        check (app_mode in ('local', 'evaluation')),
    created_at timestamptz not null default now(),
    constraint field_captures_status_payload_check
        check (
            (status in ('unavailable', 'error') and predicted_stage is null and predicted_probs is null)
            or (status = 'uncertain' and predicted_stage is null)
            or (status = 'estimate' and predicted_stage is not null and predicted_probs is not null)
        ),
    constraint field_captures_fruit_owner_fkey
        foreign key (fruit_id, owner_id)
        references public.field_fruits (fruit_id, owner_id)
        on delete restrict,
    constraint field_captures_storage_path_format_check
        check (
            storage_path = lower(owner_id::text) || '/' || lower(fruit_id::text) || '/' || lower(capture_id::text) || '.jpg'
        ),
    constraint field_captures_crop_bounds_check
        check (
            crop_x + crop_size <= image_width
            and crop_y + crop_size <= image_height
        ),
    constraint field_captures_image_sha256_unique
        unique (image_sha256),
    constraint field_captures_storage_path_unique
        unique (storage_path)
);

comment on table public.field_captures is
    'Append-only owner field photos and camera/model telemetry linked to field_fruits (no simulation mode).';
comment on column public.field_captures.status is
    'Exact outcome status (unavailable, error, uncertain, estimate): unavailable/error require null predicted_stage and predicted_probs; uncertain requires null predicted_stage (probabilities allowed, never a covered class); estimate requires both non-null.';

create index if not exists idx_field_captures_owner_fruit_time
    on public.field_captures (owner_id, fruit_id, captured_at asc);

create index if not exists idx_field_captures_fruit_id
    on public.field_captures (fruit_id);

-- ---------------------------------------------------------------------------
-- 4. Triggers — split transition, identity immutability, freeze & append-only
-- ---------------------------------------------------------------------------

create or replace function public.guard_field_fruits_before_write()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
    if tg_op = 'INSERT' then
        if new.split_role <> 'unassigned' then
            raise exception
                'field_fruits must be inserted with split_role = ''unassigned'' (got %)',
                new.split_role
                using errcode = 'check_violation';
        end if;

        if new.frozen_at is not null then
            raise exception 'field_fruits cannot be inserted already frozen (frozen_at must be NULL)'
                using errcode = 'check_violation';
        end if;

        return new;
    end if;

    if tg_op = 'UPDATE' then
        if old.frozen_at is not null then
            raise exception
                'field_fruits row for fruit_id=% is frozen (frozen_at=%) and cannot be modified',
                old.fruit_id, old.frozen_at
                using errcode = 'check_violation';
        end if;

        -- Reject all identity edits.
        if new.fruit_id is distinct from old.fruit_id
            or new.owner_id is distinct from old.owner_id
            or new.fruit_code is distinct from old.fruit_code
            or new.session_id is distinct from old.session_id
            or new.cultivar is distinct from old.cultivar
            or new.created_at is distinct from old.created_at
        then
            raise exception
                'field_fruits identity fields (fruit_id, owner_id, fruit_code, session_id, cultivar, created_at) are immutable for fruit_id=%',
                old.fruit_id
                using errcode = 'check_violation';
        end if;

        -- Enforce one-way split_role assignment strictly before the first capture.
        if new.split_role is distinct from old.split_role then
            if old.split_role <> 'unassigned' then
                raise exception
                    'field_fruits.split_role cannot be reassigned once set (fruit_id=%: % -> %)',
                    old.fruit_id, old.split_role, new.split_role
                    using errcode = 'check_violation';
            end if;

            if exists (select 1 from public.field_captures c where c.fruit_id = old.fruit_id) then
                raise exception
                    'field_fruits.split_role must be assigned before the first capture (fruit_id=%)',
                    old.fruit_id
                    using errcode = 'check_violation';
            end if;
        end if;

        if new.frozen_at is not null and new.split_role = 'unassigned' then
            raise exception
                'cannot freeze an unassigned fruit (fruit_id=%); assign split_role first',
                old.fruit_id
                using errcode = 'check_violation';
        end if;

        new.updated_at := now();
        return new;
    end if;

    if tg_op = 'DELETE' then
        if old.frozen_at is not null then
            raise exception
                'field_fruits row for fruit_id=% is frozen and cannot be deleted',
                old.fruit_id
                using errcode = 'check_violation';
        end if;

        if old.split_role <> 'unassigned' then
            raise exception
                'field_fruits row for fruit_id=% already has split_role=% and cannot be deleted',
                old.fruit_id, old.split_role
                using errcode = 'check_violation';
        end if;

        if exists (select 1 from public.field_captures c where c.fruit_id = old.fruit_id) then
            raise exception
                'field_fruits row for fruit_id=% has captures and cannot be deleted',
                old.fruit_id
                using errcode = 'check_violation';
        end if;

        return old;
    end if;

    return null;
end;
$$;

drop trigger if exists trg_field_fruits_guard on public.field_fruits;
create trigger trg_field_fruits_guard
before insert or update or delete on public.field_fruits
for each row
execute function public.guard_field_fruits_before_write();

create or replace function public.guard_field_captures_before_write()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
declare
    parent_role public.field_split_role;
    parent_frozen_at timestamptz;
begin
    if tg_op in ('UPDATE', 'DELETE') then
        raise exception
            'field_captures is append-only; % on capture_id=% is forbidden',
            tg_op, old.capture_id
            using errcode = 'check_violation';
    end if;

    if tg_op = 'INSERT' then
        -- FOR SHARE prevents a concurrent split_role or frozen_at race on the parent fruit.
        select split_role, frozen_at
        into parent_role, parent_frozen_at
        from public.field_fruits
        where fruit_id = new.fruit_id
          and owner_id = new.owner_id
        for share;

        if not found then
            raise exception
                'parent field_fruits row not found for fruit_id=% and owner_id=%',
                new.fruit_id, new.owner_id
                using errcode = 'foreign_key_violation';
        end if;

        if parent_role = 'unassigned' then
            raise exception
                'cannot insert capture for unassigned fruit_id=%; assign split_role before first capture',
                new.fruit_id
                using errcode = 'check_violation';
        end if;

        if parent_frozen_at is not null then
            raise exception
                'cannot insert late capture for frozen fruit_id=% (frozen_at=%)',
                new.fruit_id, parent_frozen_at
                using errcode = 'check_violation';
        end if;

        return new;
    end if;

    return null;
end;
$$;

drop trigger if exists trg_field_captures_guard on public.field_captures;
create trigger trg_field_captures_guard
before insert or update or delete on public.field_captures
for each row
execute function public.guard_field_captures_before_write();

-- ---------------------------------------------------------------------------
-- 5. Table privileges & strict owner-only RLS (zero anon / public access)
-- ---------------------------------------------------------------------------

-- Revoke broad Supabase default grants FIRST (eliminating inherited TRUNCATE/DELETE/UPDATE/REFERENCES/TRIGGER
-- outside RLS) from PUBLIC, anon, and authenticated before granting minimal privileges.
revoke all on table public.field_fruits, public.field_captures from public, anon, authenticated;

-- Explicitly grant ONLY minimum privileges:
--   * field_fruits: SELECT, INSERT, UPDATE (no DELETE, no TRUNCATE).
--   * field_captures: append-only SELECT, INSERT (no UPDATE, no DELETE, no TRUNCATE).
grant select, insert, update on table public.field_fruits to authenticated;
grant select, insert on table public.field_captures to authenticated;

revoke all on function public.guard_field_fruits_before_write(), public.guard_field_captures_before_write()
    from public, anon;
grant execute on function public.guard_field_fruits_before_write(), public.guard_field_captures_before_write()
    to authenticated;

alter table public.field_fruits enable row level security;
alter table public.field_fruits force row level security;

alter table public.field_captures enable row level security;
alter table public.field_captures force row level security;

drop policy if exists field_fruits_owner_select on public.field_fruits;
create policy field_fruits_owner_select
    on public.field_fruits
    for select
    to authenticated
    using (owner_id = (select auth.uid()));

drop policy if exists field_fruits_owner_insert on public.field_fruits;
create policy field_fruits_owner_insert
    on public.field_fruits
    for insert
    to authenticated
    with check (
        owner_id = (select auth.uid())
        and split_role = 'unassigned'
        and frozen_at is null
    );

drop policy if exists field_fruits_owner_update on public.field_fruits;
create policy field_fruits_owner_update
    on public.field_fruits
    for update
    to authenticated
    using (
        owner_id = (select auth.uid())
        and frozen_at is null
    )
    with check (owner_id = (select auth.uid()));

-- Explicitly drop any stray delete policy on field_fruits (authenticated has no DELETE privilege).
drop policy if exists field_fruits_owner_delete on public.field_fruits;

drop policy if exists field_captures_owner_select on public.field_captures;
create policy field_captures_owner_select
    on public.field_captures
    for select
    to authenticated
    using (owner_id = (select auth.uid()));

drop policy if exists field_captures_owner_insert on public.field_captures;
create policy field_captures_owner_insert
    on public.field_captures
    for insert
    to authenticated
    with check (
        owner_id = (select auth.uid())
        and exists (
            select 1
            from public.field_fruits f
            where f.fruit_id = field_captures.fruit_id
              and f.owner_id = (select auth.uid())
              and f.split_role <> 'unassigned'
              and f.frozen_at is null
        )
    );

-- Explicitly drop any stray update/delete policies on append-only field_captures.
drop policy if exists field_captures_owner_update on public.field_captures;
drop policy if exists field_captures_owner_delete on public.field_captures;

-- ---------------------------------------------------------------------------
-- 6. Private Storage bucket `field-captures` (SELECT/INSERT only, zero anon)
-- ---------------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
    'field-captures',
    'field-captures',
    false,
    20971520, -- 20 MiB per JPEG capture
    array['image/jpeg']
)
on conflict (id) do update
set
    public = false,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

-- Restrict storage.objects strictly to authenticated owner SELECT (download) and INSERT (upload)
-- for exact matching owned capture path `<owner_uuid>/<fruit_uuid>/<capture_uuid>.jpg`.
-- Overwrite/UPDATE (including x-upsert) and DELETE are explicitly prohibited via restrictive policies.
-- Signed URLs are disabled/unused at both bucket and API level: clients and pull scripts download
-- objects exclusively via authenticated owner-JWT GET /storage/v1/object/field-captures/<storage_path>.
drop policy if exists field_captures_storage_owner_select on storage.objects;
create policy field_captures_storage_owner_select
    on storage.objects
    for select
    to authenticated
    using (
        bucket_id = 'field-captures'
        and name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.jpg$'
        and array_length(storage.foldername(name), 1) = 2
        and (storage.foldername(name))[1] = lower((select auth.uid())::text)
        and exists (
            select 1
            from public.field_captures c
            where c.storage_path = storage.objects.name
              and c.owner_id = (select auth.uid())
        )
    );

drop policy if exists field_captures_storage_owner_insert on storage.objects;
create policy field_captures_storage_owner_insert
    on storage.objects
    for insert
    to authenticated
    with check (
        bucket_id = 'field-captures'
        and name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.jpg$'
        and array_length(storage.foldername(name), 1) = 2
        and (storage.foldername(name))[1] = lower((select auth.uid())::text)
        and exists (
            select 1
            from public.field_fruits f
            where lower(f.fruit_id::text) = (storage.foldername(name))[2]
              and f.owner_id = (select auth.uid())
              and f.split_role <> 'unassigned'
              and f.frozen_at is null
        )
        and not exists (
            select 1
            from public.field_captures c
            where c.storage_path = storage.objects.name
        )
    );

drop policy if exists field_captures_storage_owner_update on storage.objects;
drop policy if exists field_captures_storage_owner_delete on storage.objects;

drop policy if exists field_captures_storage_no_update on storage.objects;
create policy field_captures_storage_no_update
    on storage.objects
    as restrictive
    for update
    to public
    using (bucket_id <> 'field-captures')
    with check (bucket_id <> 'field-captures');

drop policy if exists field_captures_storage_no_delete on storage.objects;
create policy field_captures_storage_no_delete
    on storage.objects
    as restrictive
    for delete
    to public
    using (bucket_id <> 'field-captures');

drop policy if exists field_captures_storage_no_anon on storage.objects;
create policy field_captures_storage_no_anon
    on storage.objects
    as restrictive
    for all
    to anon
    using (bucket_id <> 'field-captures')
    with check (bucket_id <> 'field-captures');
