begin;
set local lock_timeout = '3s';
set local statement_timeout = '60s';
set local search_path = public;

-- OPSIONAL, PERLU PERSETUJUAN TERPISAH: menyentuh jalur tulis worker.
-- Tujuan: pesanan baru (INSERT) dan perubahan nyata di pos_transactions dan
-- pos_transaction_items disiarkan realtime, tanpa banjir event palsu.
--
-- Worker meng-upsert ulang semua transaksi dan item hari itu tiap siklus.
-- Tanpa trigger ini, tiap upsert menghasilkan event UPDATE walaupun isinya
-- sama. Fungsi bawaan Postgres suppress_redundant_updates_trigger()
-- membatalkan UPDATE yang isinya identik, sehingga tidak ada tulisan dan
-- tidak ada event. lib/sync.ts hanya mengecek error dari upsert (tanpa
-- .select()), jadi pembatalan ini tidak mengubah perilaku worker.
--
-- Nama diawali "z_" agar berjalan paling akhir (urut abjad), setelah trigger
-- lain seperti pos_item_status_change.

-- pos_transactions
drop trigger if exists z_suppress_redundant_updates on public.pos_transactions;
create trigger z_suppress_redundant_updates
  before update on public.pos_transactions
  for each row
  execute function suppress_redundant_updates_trigger();

-- pos_transaction_items
drop trigger if exists z_suppress_redundant_updates on public.pos_transaction_items;
create trigger z_suppress_redundant_updates
  before update on public.pos_transaction_items
  for each row
  execute function suppress_redundant_updates_trigger();

-- Realtime publication, idempotent dan aman jika publication tidak ada.
do $$
declare
  t text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach t in array array['pos_transactions', 'pos_transaction_items'] loop
      if not exists (
        select 1 from pg_publication_tables
        where pubname = 'supabase_realtime'
          and schemaname = 'public'
          and tablename = t
      ) then
        execute format('alter publication supabase_realtime add table public.%I', t);
      end if;
    end loop;
  end if;
end $$;

commit;

-- Rollback (manual, jika diperlukan):
--   alter publication supabase_realtime drop table public.pos_transactions;
--   alter publication supabase_realtime drop table public.pos_transaction_items;
--   drop trigger if exists z_suppress_redundant_updates on public.pos_transactions;
--   drop trigger if exists z_suppress_redundant_updates on public.pos_transaction_items;
