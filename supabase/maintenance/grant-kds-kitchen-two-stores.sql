-- Core spark-kaspin. Run after the current KDS migration.
-- Sarkop Jatinangor and Sarkop Tanjung Satu (Palu).
BEGIN;

DO $$
DECLARE
  kitchen_email constant text := 'sarkopkitchen@gmail.com';
  kitchen_user_id uuid;
  allowed_store_ids constant uuid[] := ARRAY[
    '658fc576-2940-4bb4-9b79-a0c1519ff7a0'::uuid,
    'f5fc6b5f-6ecf-4f2b-9258-df4ec23dd07e'::uuid
  ];
BEGIN
  SELECT u.id INTO STRICT kitchen_user_id
  FROM auth.users u
  WHERE lower(u.email) = kitchen_email;

  IF (SELECT count(*) FROM public.stores s WHERE s.id = ANY(allowed_store_ids) AND s.active)
     <> cardinality(allowed_store_ids) THEN
    RAISE EXCEPTION 'Both approved Core stores must exist and be active before granting kitchen access';
  END IF;

  INSERT INTO public.kds_authorized_users (user_id, store_id, store_ids, label, active)
  VALUES (kitchen_user_id, NULL, allowed_store_ids, 'Kitchen', true)
  ON CONFLICT (user_id) DO UPDATE
  SET store_id = NULL,
      store_ids = EXCLUDED.store_ids,
      active = true,
      updated_at = now();
EXCEPTION WHEN NO_DATA_FOUND THEN
  RAISE EXCEPTION 'Create the Auth account % in Core before granting KDS access', kitchen_email;
END $$;

COMMIT;

SELECT u.email, s.id AS store_id, s.name AS store_name, k.active
FROM public.kds_authorized_users k
JOIN auth.users u ON u.id = k.user_id
JOIN public.stores s ON s.id = ANY(k.store_ids) AND s.active
WHERE lower(u.email) = 'sarkopkitchen@gmail.com'
ORDER BY s.name;
