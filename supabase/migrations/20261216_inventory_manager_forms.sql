begin;

alter table public.receivings drop constraint if exists receivings_received_by_check;
alter table public.receivings add constraint receivings_received_by_check check (
  received_by in ('Andi Salsa','Chandra','Erel Faizar','Erlina','Fathir','Hanifatun','Hikma','Ihza Nataya','Nabila','Niatri','Shalsa Audri','Vizhal','Wardana','Zulkifli')
  or (submitted_by <> 'employee-form' and received_by = submitted_by and length(btrim(received_by)) between 1 and 200)
);

alter table public.stock_opnames drop constraint if exists stock_opnames_counted_by_check;
alter table public.stock_opnames add constraint stock_opnames_counted_by_check check (
  counted_by in ('Andi Salsa','Chandra','Erel Faizar','Erlina','Fathir','Hanifatun','Hikma','Ihza Nataya','Nabila','Niatri','Shalsa Audri','Vizhal','Wardana','Zulkifli')
  or (submitted_by <> 'employee-form' and counted_by = submitted_by and length(btrim(counted_by)) between 1 and 200)
);

commit;
