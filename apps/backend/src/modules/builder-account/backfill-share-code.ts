/**
 * The one-time data step of Migration20261224100000 (issue 1589): quotations made before
 * `quotation.share_code` existed get the code of the shared link their PDF's QR code opens. That
 * link was stored from the same pricing as the quotation, so it has the same lines and total;
 * when several links match (the same lines reached from different answers), the one made closest
 * before the quotation is taken. Staff quotations have no shared link. Quotations that already
 * have a code are left alone, so running it again changes nothing. It is its own file so the
 * integration test can run the exact statement; it is part of a released migration, so it must
 * not change.
 */
export const BACKFILL_QUOTATION_SHARE_CODE_SQL = `
update quotation q
   set share_code = (
     select s.code from shared_package s
      where s.deleted_at is null and s.total_at_share = q.total and s.lines_at_share = q.lines
      order by (s.created_at <= q.created_at) desc, abs(extract(epoch from (s.created_at - q.created_at)))
      limit 1)
 where q.share_code is null and q.source = 'builder'
   and exists (
     select 1 from shared_package s
      where s.deleted_at is null and s.total_at_share = q.total and s.lines_at_share = q.lines)
`;
