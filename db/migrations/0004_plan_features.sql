-- What each plan switches on. Limits (products, staff, shops) stay in their own columns.
alter table plans add column allows text[] not null default '{}';
update plans set allows = '{domain,riders,reminders}' where id = 'grow';
update plans set allows = '{domain,riders,reminders,partners}' where id = 'scale';
