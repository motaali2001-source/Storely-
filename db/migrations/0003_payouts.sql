-- Settling up: cash riders collected, fees they earned, and what partner shops are owed.
create table payouts (
  store_id bigint not null references stores (id) on delete cascade,
  id bigint generated always as identity,
  kind text not null check (kind in ('rider', 'partner')),
  subject_id bigint not null,                -- rider or partner outlet
  parcels int not null,
  earned int not null,                       -- delivery fees, or the partner's share of sales
  cash int not null default 0,               -- cash they collected and still hold
  amount int not null,                       -- earned minus cash: paid to them, or received from them when negative
  note text not null default '', actor text not null,
  created_at timestamptz not null default now(),
  primary key (store_id, id)
);
create index payouts_subject on payouts (store_id, kind, subject_id, id desc);
alter table payouts enable row level security;
create policy tenant on payouts to storely_app using (store_id = (select app_store())) with check (store_id = (select app_store()));
grant select, insert, update, delete on payouts to storely_app;

alter table fulfilments
  add column commission_bps int not null default 0,   -- the partner's rate on the day of the sale
  add column rider_payout_id bigint, add column partner_payout_id bigint,
  add foreign key (store_id, rider_payout_id) references payouts (store_id, id),
  add foreign key (store_id, partner_payout_id) references payouts (store_id, id);
create index fulfilments_rider_due on fulfilments (store_id, rider_id) include (rider_fee, cash) where rider_payout_id is null and status in ('delivered', 'returned');
create index fulfilments_partner_due on fulfilments (store_id, outlet_id) where partner_payout_id is null and status = 'delivered';
create index fulfilments_rider_paid on fulfilments (store_id, rider_payout_id) where rider_payout_id is not null;
create index fulfilments_partner_paid on fulfilments (store_id, partner_payout_id) where partner_payout_id is not null;
