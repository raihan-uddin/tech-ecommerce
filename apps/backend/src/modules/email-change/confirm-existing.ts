/**
 * The one-time data step of Migration20261224153000 (issue 1588; lead decision 24 Dec 2026):
 * customer accounts that exist when the confirmed flag arrives are treated as confirmed when
 * - a Google login of the account has that address, verified by Google;
 * - or the account changed to that address through the email-change link (issue 789; those
 *   links are kept 30 days);
 * - or the account has placed at least one order with that address.
 * Everyone else confirms through the link. Customers that already have a row are left alone, so
 * running it again adds nothing. One pass over the customers: the Google logins are read once
 * and joined (the login's customer id sits in JSON, which has no index), and the email-change
 * and order lookups go by \`customer_id\`, which both tables index. It is its own file so the integration test can run the exact
 * statement; it is part of a released migration, so it must not change.
 */
export const CONFIRM_EXISTING_CUSTOMERS_SQL = `
with google as (
  select distinct a.app_metadata->>'customer_id' as customer_id,
         lower(p.user_metadata->>'email') as email
    from provider_identity p
    join auth_identity a on a.id = p.auth_identity_id
   where p.provider = 'google' and p.deleted_at is null and a.deleted_at is null
     and p.user_metadata->>'email_verified' = 'true'
)
insert into customer_email_confirmation (id, customer_id, email, confirmed_at, source)
select 'emconf_' || md5(c.id), c.id, lower(c.email), now(), s.source
  from customer c
  left join google g on g.customer_id = c.id and g.email = lower(c.email)
  cross join lateral (
    select case
      when g.customer_id is not null then 'google'
      when exists (
        select 1 from email_change_token t
         where t.customer_id = c.id and t.consumed_at is not null
           and t.new_email = lower(c.email)) then 'email_change'
      when exists (
        select 1 from "order" o
         where o.customer_id = c.id and o.deleted_at is null and o.is_draft_order = false
           and o.canceled_at is null
           and lower(o.email) = lower(c.email)) then 'order'
    end as source
  ) s
 where c.has_account = true and c.deleted_at is null and c.email is not null and c.email <> ''
   and s.source is not null
   and not exists (
     select 1 from customer_email_confirmation e
      where e.customer_id = c.id and e.deleted_at is null)
`;
