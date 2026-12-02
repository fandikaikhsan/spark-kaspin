-- Run only on a verified local/test database. All fixtures roll back.
begin;
insert into stores(id,name,time_zone,utc_offset,is_default,active) values('00000000-0000-4000-8000-00000000d150','Discount test','Asia/Makassar','+08:00',false,true);
insert into pos_transactions(store_id,transaction_code,receipt_number,business_date,business_hour,occurred_at,subtotal,grand_total,payment_type,discount_amount,tax_amount) values
('00000000-0000-4000-8000-00000000d150','discount-test-meal',1,'2026-12-02',10,'2026-12-02T10:00:00+08:00',100,0,'tunai',100,0),
('00000000-0000-4000-8000-00000000d150','discount-test-partial',2,'2026-12-02',11,'2026-12-02T11:00:00+08:00',100,88,'tunai',20,8),
('00000000-0000-4000-8000-00000000d150','discount-test-tax',3,'2026-12-02',12,'2026-12-02T12:00:00+08:00',100,110,'tunai',0,10),
('00000000-0000-4000-8000-00000000d150','discount-test-old-zero',4,'2026-12-02',13,'2026-12-02T13:00:00+08:00',100,0,'tunai',null,null);
insert into pos_transaction_items(store_id,transaction_code,line_number,item_code,item_name,category,quantity,returned_quantity,gross_sales) values
('00000000-0000-4000-8000-00000000d150','discount-test-meal',0,'test-food','Food','Food',2,0,100),
('00000000-0000-4000-8000-00000000d150','discount-test-partial',0,'test-food','Food','Food',1,0,60),
('00000000-0000-4000-8000-00000000d150','discount-test-partial',1,'test-drink','Drink','Drink',1,0,40),
('00000000-0000-4000-8000-00000000d150','discount-test-tax',0,'test-food','Food','Food',1,0,100),
('00000000-0000-4000-8000-00000000d150','discount-test-old-zero',0,'test-food','Food','Food',1,0,100);
do $$ begin
 if (select sum(revenue) from pos_hourly_item_net_sales where store_id='00000000-0000-4000-8000-00000000d150')<>180 then raise exception 'Net totals include discounts/tax'; end if;
 if (select sum(quantity) from pos_hourly_item_net_sales where store_id='00000000-0000-4000-8000-00000000d150')<>6 then raise exception 'Meal quantities lost'; end if;
 if (select revenue from pos_hourly_item_net_sales where store_id='00000000-0000-4000-8000-00000000d150' and business_hour=11 and item_code='test-food')<>48 then raise exception 'Partial discount allocation incorrect'; end if;
 if has_table_privilege('anon','public.pos_hourly_item_net_sales','SELECT') then raise exception 'Public pricing access'; end if;
end $$;
rollback;
