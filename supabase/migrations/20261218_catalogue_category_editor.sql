begin;
grant update(name) on public.item_categories, public.product_categories, public.categories to service_role;
grant delete on public.item_categories, public.product_categories, public.categories to service_role;
notify pgrst,'reload schema';
commit;
