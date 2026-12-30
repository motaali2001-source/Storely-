-- Found by opening every page and making every kind of change on a store with 100,000 products and 300,000 orders.
-- Most of these are partial: they hold only the few rows a screen asks for, so they cost almost nothing on the others.

-- Orders: what a code brought in, what a friend brought in, and what was delivered lately.
create index orders_coupon on orders (store_id, coupon) include (status, total, discount) where coupon is not null;
create index orders_referrer on orders (store_id, referrer_id) where referrer_id is not null;
create index orders_delivered on orders (store_id, delivered_at) where delivered_at is not null;
-- "Who comes back" walks through each customer's orders in turn. With these columns inside, it never has to open the orders themselves.
drop index orders_customer;
create index orders_customer on orders (store_id, customer_id, id desc) include (created_at, status, mode);
drop index customers_back;
create index customers_back on customers (store_id, orders_n) include (spent);

-- The cash drawer: money taken at pickups since it was opened.
create index fulfilments_cash on fulfilments (store_id, outlet_id, delivered_at) where cash > 0 and rider_id is null;

-- Store credit and gift cards: what the shop still owes, and what moved this month.
create index customers_credit on customers (store_id) include (credit) where credit > 0;
create index gift_cards_live on gift_cards (store_id) include (amount) where status = 'active';
create index credit_moves_recent on credit_moves (store_id, created_at) include (kind, amount);

-- Reviews of one product, whatever their state. This one serves the product page too, so the old one can go.
create index reviews_of on reviews (store_id, product_id, id desc) include (status, stars);
drop index reviews_product;

-- Counted when a campaign ends, instead of every time the list is opened.
alter table campaigns add column sent int not null default 0, add column failed int not null default 0;
update campaigns c set (sent, failed) = (select count(*) filter (where status = 'sent'), count(*) filter (where status = 'failed') from campaign_sends s where s.store_id = c.store_id and s.campaign_id = c.id) where done_at is not null;
create index campaign_sends_failed on campaign_sends (store_id, campaign_id) where status = 'failed';

-- The platform's own desk.
create index tickets_last on tickets (last_at desc, id desc);
create index tickets_new on tickets (created_at) include (first_answer_at, stars);
create index tickets_open on tickets (status, owner_id) where status <> 'done';
create index tickets_words on tickets using gin (subject gin_trgm_ops);
create index plan_months_store on plan_months (store_id);

-- The tenant rules check every row before any function may look at it, so a search for lower(email) or upper(code) could
-- not use an index at all. Emails are now always kept in small letters and codes in capitals, and compared as they are.
create function small_email() returns trigger language plpgsql as $$ begin new.email := lower(new.email); return new; end $$;
update customers set email = lower(email) where email <> lower(email);
update orders set email = lower(email) where email <> lower(email);
create trigger customers_small_email before insert or update of email on customers for each row when (new.email is not null) execute function small_email();
create trigger orders_small_email before insert or update of email on orders for each row when (new.email is not null) execute function small_email();
drop index customers_email;
create index customers_email on customers (store_id, email) where email is not null;
drop index orders_email;
create index orders_email on orders (store_id, email, id desc) where email is not null;
update discounts set code = upper(code) where code <> upper(code);
update orders set coupon = upper(coupon) where coupon <> upper(coupon);
drop index discounts_code;
create unique index discounts_code on discounts (store_id, code);
alter table discounts add constraint discounts_code_big check (code = upper(code));

-- Written with every product and never asked: smart collections look at all products of a store once, when a rule changes.
drop index products_tags;
