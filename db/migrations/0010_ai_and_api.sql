-- The assistant, keys for other software, webhooks, notices and phone notifications.

-- ───── Assistant ─────
alter table plans add column ai_limit int default 30;            -- answers a month; null = no limit, 0 = not part of the plan
update plans set ai_limit = 300 where id = 'grow';
update plans set ai_limit = 2000 where id = 'scale';
create table ai_usage (
  store_id bigint not null references stores (id) on delete cascade, month date not null,
  answers int not null default 0, input bigint not null default 0, cached bigint not null default 0, output bigint not null default 0,
  primary key (store_id, month)
);
create index ai_usage_month on ai_usage (month);
create table ai_chats (
  store_id bigint not null references stores (id) on delete cascade, id bigint generated always as identity, user_id bigint not null references users (id) on delete cascade,
  title text not null default '', model text not null,
  system text not null, tools jsonb not null,                    -- exactly as first sent: a conversation may only grow, its beginning must not change
  pending jsonb,                                                 -- answers from tools, held back until the person decides on a change
  busy_until timestamptz, created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  primary key (store_id, id)
);
create index ai_chats_mine on ai_chats (store_id, user_id, updated_at desc);
create index ai_chats_user on ai_chats (user_id);
create index ai_chats_old on ai_chats (updated_at);
create table ai_messages (
  store_id bigint not null, id bigint generated always as identity, chat_id bigint not null,
  role text not null check (role in ('user', 'assistant')), content jsonb not null, created_at timestamptz not null default now(),
  primary key (store_id, id), foreign key (store_id, chat_id) references ai_chats (store_id, id) on delete cascade
);
create index ai_messages_chat on ai_messages (store_id, chat_id, id);
-- A change the assistant wants to make. Nothing happens until a person says yes.
create table ai_actions (
  store_id bigint not null, id bigint generated always as identity, chat_id bigint not null, use_id text not null,
  tool text not null, input jsonb not null, preview jsonb not null, status text not null default 'waiting' check (status in ('waiting', 'done', 'declined', 'failed')),
  result text, actor text, created_at timestamptz not null default now(), decided_at timestamptz,
  primary key (store_id, id), foreign key (store_id, chat_id) references ai_chats (store_id, id) on delete cascade
);
create index ai_actions_chat on ai_actions (store_id, chat_id, id);

-- ───── Keys for other software ─────
create table api_keys (
  store_id bigint not null references stores (id) on delete cascade, id bigint generated always as identity,
  name text not null, prefix text not null, hash bytea not null, perms text[] not null, actor text not null,     -- only the hash is kept: a lost key cannot be read back, by anyone
  created_at timestamptz not null default now(), last_used_at timestamptz, expires_at timestamptz, revoked_at timestamptz,
  primary key (store_id, id)
);
create unique index api_keys_hash on api_keys (hash);
-- "Idempotency-Key": the same request sent twice gets the first answer again instead of a second order.
create table api_replies (
  store_id bigint not null, key_id bigint not null, idem text not null, hash text not null, status int, body jsonb, created_at timestamptz not null default now(),
  primary key (store_id, key_id, idem), foreign key (store_id, key_id) references api_keys (store_id, id) on delete cascade
);
create index api_replies_old on api_replies (created_at);

-- ───── Webhooks: we tell other software when something happens ─────
create table webhooks (
  store_id bigint not null references stores (id) on delete cascade, id bigint generated always as identity,
  url text not null, topics text[] not null, secret text not null, note text not null default '', active boolean not null default true,
  fails int not null default 0, last_ok_at timestamptz, last_error text, created_at timestamptz not null default now(),
  primary key (store_id, id)
);
create table webhook_sends (
  store_id bigint not null, id bigint generated always as identity, webhook_id bigint not null, topic text not null, payload jsonb not null,
  status text not null default 'waiting' check (status in ('waiting', 'sent', 'failed')), code int, error text, tries int not null default 0,
  created_at timestamptz not null default now(), sent_at timestamptz,
  primary key (store_id, id), foreign key (store_id, webhook_id) references webhooks (store_id, id) on delete cascade
);
create index webhook_sends_hook on webhook_sends (store_id, webhook_id, id desc);
create index webhook_sends_old on webhook_sends (created_at);

-- Postgres raises these itself, so no screen, app or import can forget to. A store without webhooks pays for one look at an empty index.
create function tell_hooks(p_store bigint, p_topic text, p_id bigint) returns void language sql as $$
  insert into jobs (store_id, kind, payload, dedupe) select p_store, 'hook.fan', jsonb_build_object('topic', p_topic, 'id', p_id), 'hook:' || p_store || ':' || p_topic || ':' || p_id
  where exists (select 1 from webhooks where store_id = p_store and active and topics @> array[p_topic]) on conflict do nothing
$$;
create function hook_orders() returns trigger language plpgsql as $$
begin
  if new.mode = 'digital' then return null; end if;
  if tg_op = 'INSERT' then
    if new.status <> 'pending' then perform tell_hooks(new.store_id, 'order.placed', new.id); end if;
    if new.payment_status = 'paid' then perform tell_hooks(new.store_id, 'order.paid', new.id); end if;
    return null;
  end if;
  if old.status = 'pending' and new.status not in ('pending', 'cancelled') then perform tell_hooks(new.store_id, 'order.placed', new.id); end if;
  if new.payment_status = 'paid' and old.payment_status = 'unpaid' then perform tell_hooks(new.store_id, 'order.paid', new.id); end if;
  if new.refunded > old.refunded then perform tell_hooks(new.store_id, 'order.refunded', new.id); end if;
  if new.status is distinct from old.status and new.status in ('shipped', 'delivered', 'cancelled', 'returned') and not (new.status = 'cancelled' and old.status = 'pending') then perform tell_hooks(new.store_id, 'order.' || new.status, new.id); end if;
  return null;
end $$;
create trigger orders_hook after insert or update of status, payment_status, refunded on orders for each row execute function hook_orders();
create function hook_returns() returns trigger language plpgsql as $$
begin
  if tg_op = 'INSERT' then perform tell_hooks(new.store_id, 'return.asked', new.id);
  elsif new.status = 'closed' and old.status <> 'closed' then perform tell_hooks(new.store_id, 'return.closed', new.id); end if;
  return null;
end $$;
create trigger returns_hook after insert or update of status on returns for each row execute function hook_returns();
create function hook_products() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then perform tell_hooks(old.store_id, 'product.removed', old.id); return null; end if;
  if tg_op = 'UPDATE' then
    if new.in_stock is distinct from old.in_stock and new.status = 'active' then perform tell_hooks(new.store_id, case when new.in_stock then 'stock.back' else 'stock.out' end, new.id); end if;
    if (new.title, new.description, new.status, new.price, new.price_max, new.mrp, new.updated_at) is not distinct from (old.title, old.description, old.status, old.price, old.price_max, old.mrp, old.updated_at) then return null; end if;
  end if;
  perform tell_hooks(new.store_id, 'product.saved', new.id); return null;
end $$;
create trigger products_hook after insert or delete or update of title, description, status, price, price_max, mrp, in_stock, updated_at on products for each row execute function hook_products();
create function hook_new() returns trigger language plpgsql as $$ begin perform tell_hooks(new.store_id, tg_argv[0], new.id); return null; end $$;
create trigger customers_hook after insert on customers for each row execute function hook_new('customer.new');
create trigger reviews_hook after insert on reviews for each row execute function hook_new('review.new');

-- ───── The bell in the admin, and notifications on phones ─────
create table notices (
  store_id bigint not null references stores (id) on delete cascade, id bigint generated always as identity,
  kind text not null, title text not null, body text not null default '', href text not null default '/', perm text not null default 'orders', created_at timestamptz not null default now(),
  primary key (store_id, id)
);
create index notices_old on notices (created_at);
create table notice_seen (
  store_id bigint not null references stores (id) on delete cascade, user_id bigint not null references users (id) on delete cascade, seen_id bigint not null,
  primary key (store_id, user_id)
);
create index notice_seen_user on notice_seen (user_id);
create table push_subs (
  id bigint generated always as identity primary key, kind text not null check (kind in ('user', 'seller', 'rider')), subject_id bigint not null, store_id bigint references stores (id) on delete cascade,
  endpoint text not null unique, p256dh text not null, auth text not null, agent text, created_at timestamptz not null default now()
);
create index push_subs_who on push_subs (kind, subject_id);
create index push_subs_store on push_subs (store_id) where store_id is not null;
alter table push_subs enable row level security;                -- no policy and no grant: only platform code may read it

do $$ declare t text; begin
  foreach t in array array['ai_usage', 'ai_chats', 'ai_messages', 'ai_actions', 'api_keys', 'api_replies', 'webhooks', 'webhook_sends', 'notices', 'notice_seen'] loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy tenant on %I to storely_app using (store_id = (select app_store())) with check (store_id = (select app_store()))', t);
    execute format('grant select, insert, update, delete on %I to storely_app', t);
  end loop;
end $$;
