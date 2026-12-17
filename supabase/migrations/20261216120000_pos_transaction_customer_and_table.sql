BEGIN;

SET LOCAL lock_timeout = '5s';

ALTER TABLE public.pos_transactions
  ADD COLUMN IF NOT EXISTS table_number text,
  ADD COLUMN IF NOT EXISTS customer_name text;

COMMENT ON COLUMN public.pos_transactions.table_number IS
  'Table number or label recorded by the POS for this transaction.';
COMMENT ON COLUMN public.pos_transactions.customer_name IS
  'Customer name recorded by the POS for this transaction.';

NOTIFY pgrst, 'reload schema';

COMMIT;
