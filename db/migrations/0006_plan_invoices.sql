-- Invoices for what brands pay the platform.

-- Numbers run one after another without gaps, as GST asks. Both sides' details are saved as they were that day,
-- because an invoice never changes afterwards. "months" also fits payments for, say, a quarter.
alter table plan_payments add column invoice_no int unique, add column invoice jsonb, add column months smallint not null default 1;
update plan_payments set months = 12 where period = 'year';

-- Tax law asks for invoices to be kept for years, so they stay when a store is deleted for good.
alter table plan_payments alter column store_id drop not null, drop constraint plan_payments_store_id_fkey,
  add constraint plan_payments_store_id_fkey foreign key (store_id) references stores (id) on delete set null;
