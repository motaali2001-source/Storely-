-- Products that need work for Google: the lists behind "Fix" on the "Google and search" page.
-- Each index holds only the products with that gap, so for a shop in good shape it is nearly empty.
-- The conditions must stay word for word the same as GAPS in src/core/seo.ts, or Postgres cannot use them.
create index products_gap_photo on products (store_id, updated_at desc, id desc) where status = 'active' and jsonb_array_length(images) = 0;
create index products_gap_words on products (store_id, updated_at desc, id desc) where status = 'active' and length(description) < 60;
create index products_gap_alt on products (store_id, updated_at desc, id desc) where status = 'active' and images @? '$[*] ? (!exists (@.alt) || @.alt == null || @.alt == "")';
create index products_gap_title on products (store_id, updated_at desc, id desc) where status = 'active' and length(coalesce(seo_title, title)) > 60;
