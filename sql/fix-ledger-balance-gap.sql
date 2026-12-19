-- =============================================================================
-- Closes the gap between an account's saved balance and its cash/bank entries
-- (left by the old "expense edit recorded as ₹0" bug).
--
-- For every account where they differ, adds ONE correction entry for the
-- difference, so the entries add up to the saved balance. The saved balance
-- itself is NOT changed (it already reflects the edited expense amounts).
--
-- Before running: run query 1) and 2) of check-ledger-consistency.sql and make
-- sure every difference is explained by an expense edit. Count the cash drawer
-- if you can — it should match the saved balance.
--
-- Run when nobody is using the app. A backup is taken automatically
-- (ledgerly_flatten writes ledgerly_app_state_backup). Production uses the
-- split format, so this flattens first; the app moves back to parts on its
-- next save.
-- =============================================================================

BEGIN;

select ledgerly_flatten();

DO $$
DECLARE
  n int;
  now_iso text := to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
BEGIN
  WITH acc AS (
    SELECT a->>0 AS id, a->1 AS v
    FROM ledgerly_app_state s, jsonb_array_elements(s.state->'accounts') a
    WHERE s.id = 'main'
  ),
  gap AS (
    SELECT acc.id, acc.v,
           (acc.v->>'currentBal')::numeric - (acc.v->>'openingBal')::numeric
             - coalesce(sum(CASE WHEN t->1->>'direction' = 'CREDIT' THEN (t->1->>'amount')::numeric
                                 ELSE -(t->1->>'amount')::numeric END), 0) AS diff
    FROM acc
    LEFT JOIN ledgerly_app_state s ON s.id = 'main'
    LEFT JOIN LATERAL jsonb_array_elements(s.state->'transactions') t ON t->1->>'accountId' = acc.id
    GROUP BY acc.id, acc.v
  ),
  fix AS (
    SELECT jsonb_agg(jsonb_build_array(tid, jsonb_build_object(
             'id', tid,
             'instituteId', v->>'instituteId',
             'accountId', id,
             'direction', CASE WHEN diff < 0 THEN 'DEBIT' ELSE 'CREDIT' END,
             'amount', abs(diff),
             'balanceAfter', (v->>'currentBal')::numeric,
             'reference', 'Balance correction — earlier expense edit not recorded (' || abs(diff) || ')',
             'occurredAt', now_iso,
             'createdAt', now_iso))) AS rows
    FROM (SELECT *, 'txn_fix_' || substr(md5(id || now_iso), 1, 12) AS tid FROM gap WHERE diff <> 0) g
  )
  UPDATE ledgerly_app_state s
  SET state = jsonb_set(s.state, '{transactions}', (s.state->'transactions') || fix.rows)
  FROM fix
  WHERE s.id = 'main' AND fix.rows IS NOT NULL;
  GET DIAGNOSTICS n = ROW_COUNT;
  RAISE NOTICE 'accounts corrected: %', CASE WHEN n = 0 THEN 'none needed' ELSE 'yes' END;
END $$;

-- check: should list the correction entries just added
SELECT t->1->>'reference' AS reference, t->1->>'direction' AS direction, t->1->>'amount' AS amount,
       (SELECT a->1->>'name' FROM jsonb_array_elements(s.state->'accounts') a WHERE a->>0 = t->1->>'accountId') AS account
FROM ledgerly_app_state s, jsonb_array_elements(s.state->'transactions') t
WHERE s.id = 'main' AND t->>0 LIKE 'txn_fix_%';

COMMIT;
