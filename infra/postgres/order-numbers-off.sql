-- Order and invoice numbers without gaps: off (issue 2271; docs/architecture/order-numbers.md §6.2).
-- Run it right before going back to a release from before this feature: that one would show and send
-- the temporary numbers below 0. Medusa's sequence numbers the orders again, as before, with gaps.
-- Numbers that orders have stay; every order below 0 gets one, drafts and unfinished orders too.
-- Not a deleted order: it stays below 0, because its number would look like a gap.
--
-- Run as a superuser on the Medusa database, with ON_ERROR_STOP=1. It is one statement: all of it
-- happens, or nothing, also without --single-transaction. Harmless when it runs again. If a lock does
-- not come within 5 seconds, nothing has changed: run it again. Never during a backup: it waits for
-- pg_dump too, and every checkout waits behind it. Undo: order-numbers-on.sql.

DO $$
DECLARE
  counter record;
  highest integer;
  unused text;
BEGIN
  -- In here, because SET LOCAL does nothing outside a transaction.
  PERFORM pg_catalog.set_config('search_path', 'pg_catalog, pg_temp', true);
  PERFORM set_config('lock_timeout', '5s', true);

  IF to_regclass('public.order_number_counter') IS NULL THEN
    RETURN;
  END IF;
  -- The order table first, then the counter. The other way round it ends in a deadlock with a
  -- checkout that is getting its number. ACCESS EXCLUSIVE, so reading orders waits too: dropping the
  -- index needs it, and asking for more later kills a transaction that read an order and changes it.
  LOCK TABLE public."order" IN ACCESS EXCLUSIVE MODE;
  SELECT * INTO counter FROM public.order_number_counter FOR UPDATE;
  IF NOT FOUND THEN
    RETURN;
  END IF;

  -- Oldest first: the numbers that came back, smallest first, then on from the last one.
  WITH waiting AS (
    SELECT id, row_number() OVER (ORDER BY created_at, display_id DESC) AS place
      FROM public."order" WHERE display_id < 0 AND deleted_at IS NULL
  ), came_back AS (
    SELECT n, row_number() OVER (ORDER BY n) AS place FROM unnest(counter.spare) n
  )
  UPDATE public."order" o
     SET display_id = coalesce(
           s.n, counter.last_number + w.place - cardinality(counter.spare)),
         updated_at = now()
    FROM waiting w LEFT JOIN came_back s USING (place)
   WHERE o.id = w.id;

  -- The highest number that was ever given: never below the floor of a restore, nor below the
  -- number of an order that was deleted since.
  SELECT greatest(
           (SELECT max(display_id) FROM public."order"),
           (SELECT max(n) FROM generate_series(counter.first_number, counter.last_number) n
             WHERE n <> ALL (counter.spare)),
           counter.first_number - 1)
    INTO highest;
  SELECT string_agg(n::text, ', ' ORDER BY n) INTO unused
    FROM unnest(counter.spare) n
   WHERE n < highest AND NOT EXISTS (SELECT 1 FROM public."order" WHERE display_id = n);
  IF unused IS NOT NULL THEN
    RAISE WARNING 'numbers that no order got and that stay a gap: %', unused;
  END IF;

  DELETE FROM public.order_number_counter;
  DROP INDEX IF EXISTS public."UX_order_real_number";
  EXECUTE format(
    'ALTER SEQUENCE %s INCREMENT BY 1 NO MINVALUE NO MAXVALUE START WITH 1 RESTART WITH %s',
    pg_get_serial_sequence('public."order"', 'display_id'), highest + 1);
  RAISE NOTICE 'order numbers without gaps are off; the next order gets %', highest + 1;
END
$$;
