begin;

create table if not exists public.pos_telegram_settings (
  singleton boolean primary key default true check (singleton),
  allowed_user_ids bigint[] not null default '{}'
    check (array_position(allowed_user_ids, null) is null
      and 0 < all (allowed_user_ids)
      and 9007199254740991 >= all (allowed_user_ids)),
  revision uuid not null default gen_random_uuid()
);

alter table public.pos_telegram_settings enable row level security;
revoke all on public.pos_telegram_settings from public, anon, authenticated;
grant select, insert, update on public.pos_telegram_settings to service_role;

commit;
