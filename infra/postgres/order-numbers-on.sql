-- Order and invoice numbers without gaps: on (issue 2271; docs/architecture/order-numbers.md §6.1).
-- From here on Medusa's sequence hands out temporary numbers below 0, and the shop gives an order
-- its real number, from order_number_counter, when the order is finished.
--
-- NOT for use before the release that gives those numbers: every new order would stay below 0.
--
-- Run as a superuser on the Medusa database, with ON_ERROR_STOP=1. It is one statement: all of it
-- happens, or nothing, also without --single-transaction. Harmless when it runs again: with the
-- counter row there it takes no lock and changes nothing. If a lock does not come within 5 seconds,
-- nothing has changed: run it again. Undo: order-numbers-off.sql.
--
-- After a restore, set PGOPTIONS='-c technova.order_number_floor=<n>': the highest number any
-- customer may have. The series then goes on after it, also when the numbers are on already. Too low
-- gives numbers out twice; too high leaves a gap that cannot be undone. READ THE LAST LINE it prints:
-- a mistyped name of the setting is no error for Postgres, and shows there as "floor: none".

DO $$
DECLARE
  floor_text text;
  floor_number integer := 0;
  highest integer;
  twice text;
BEGIN
  -- In here, because SET LOCAL does nothing outside a transaction.
  PERFORM pg_catalog.set_config('search_path', 'pg_catalog, pg_temp', true);
  PERFORM set_config('lock_timeout', '5s', true);

  floor_text := coalesce(current_setting('technova.order_number_floor', true), '');
  IF floor_text <> '' THEN
    -- 9 digits: the longest order number the shop can look up.
    IF floor_text !~ '^[0-9]{1,9}$' THEN
      RAISE EXCEPTION 'technova.order_number_floor must be a number of 1 to 9 digits';
    END IF;
    floor_number := floor_text::integer;
  END IF;

  SELECT last_number INTO highest FROM public.order_number_counter;
  IF NOT FOUND OR floor_number > highest THEN
    -- The order table first, then the counter, as everything else that takes both. Reading goes on.
    LOCK TABLE public."order" IN EXCLUSIVE MODE;
    -- Again: another run may have written the row while this one waited.
    SELECT last_number INTO highest FROM public.order_number_counter FOR UPDATE;
    IF NOT FOUND THEN
      SELECT string_agg(display_id::text, ', ') INTO twice
        FROM (SELECT display_id FROM public."order" WHERE display_id > 0
               GROUP BY display_id HAVING count(*) > 1 ORDER BY display_id LIMIT 10) d;
      IF twice IS NOT NULL THEN
        RAISE EXCEPTION 'order numbers given twice: % (nothing was changed)', twice;
      END IF;
      CREATE UNIQUE INDEX IF NOT EXISTS "UX_order_real_number"
        ON public."order" (display_id) WHERE display_id > 0;

      -- Deleted orders count too: their numbers were given.
      SELECT greatest(max(display_id), floor_number, 0) INTO highest FROM public."order";
      INSERT INTO public.order_number_counter (id, first_number, last_number)
      VALUES ('order', highest + 1, highest);

      -- Down from -1; lower when an order has a temporary number already (a deleted order that
      -- "off" left alone, or the counter row was deleted by hand).
      EXECUTE format(
        'ALTER SEQUENCE %s INCREMENT BY -1 NO MINVALUE NO MAXVALUE START WITH -1 RESTART WITH %s',
        pg_get_serial_sequence('public."order"', 'display_id'),
        (SELECT least(min(display_id), 0) - 1 FROM public."order"));
    ELSIF floor_number > highest THEN
      UPDATE public.order_number_counter
         SET first_number = floor_number + 1, last_number = floor_number, spare = '{}',
             updated_at = now();
    END IF;
  END IF;

  SELECT last_number INTO highest FROM public.order_number_counter;
  RAISE NOTICE 'order numbers without gaps are on; floor: %; next number: %',
    CASE WHEN floor_text = '' THEN 'none'
         WHEN floor_number < highest
           THEN format('%s, too low to count (the last number is %s)', floor_number, highest)
         ELSE floor_number::text END,
    (SELECT coalesce((SELECT min(n) FROM unnest(spare) n), last_number + 1)
       FROM public.order_number_counter);
END
$$;
