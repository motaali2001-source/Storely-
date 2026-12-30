-- One counter bump. The shard is picked at random so concurrent visitors rarely touch the same row.
create function bump(p_store bigint, p_kind text, p_key text, p_n int default 1, p_value bigint default 0) returns void language sql as $$
  insert into stats (store_id, day, kind, key, shard, n, value)
  values (p_store, (now() at time zone coalesce((select timezone from stores where id = p_store), 'Asia/Kolkata'))::date, p_kind, left(coalesce(p_key, ''), 120), floor(random() * 8)::smallint, p_n, p_value)
  on conflict (store_id, day, kind, key, shard) do update set n = stats.n + excluded.n, value = stats.value + excluded.value
$$;
