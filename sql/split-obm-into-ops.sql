BEGIN;

CREATE TABLE IF NOT EXISTS ledgerly_app_state_backup AS SELECT now() AS taken_at, * FROM ledgerly_app_state WHERE false;
INSERT INTO ledgerly_app_state_backup SELECT now(), * FROM ledgerly_app_state WHERE id = 'main';

DO $$
DECLARE
  st jsonb;
  obm text; ops text;
  k text;
  now_iso text := to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
BEGIN
  SELECT state INTO st FROM ledgerly_app_state WHERE id = 'main' FOR UPDATE;
  SELECT e->>0 INTO obm FROM jsonb_array_elements(st->'institutes') e WHERE upper(e->1->>'code') = 'OBM';
  SELECT e->>0 INTO ops FROM jsonb_array_elements(st->'institutes') e WHERE upper(e->1->>'code') = 'OPS';
  IF obm IS NULL OR ops IS NULL THEN RAISE EXCEPTION 'Institute OBM or OPS not found — nothing changed'; END IF;

  -- 1) what moves -------------------------------------------------------
  CREATE TEMP TABLE mv_class ON COMMIT DROP AS
    SELECT e->>0 AS id FROM jsonb_array_elements(st->'classes') e
    WHERE e->1->>'instituteId' = obm
      AND e->1->>'name' !~* '(nursery|jr|sr|kg|play)';
  CREATE TEMP TABLE mv_student ON COMMIT DROP AS
    SELECT e->>0 AS id FROM jsonb_array_elements(st->'students') e
    WHERE e->1->>'instituteId' = obm AND e->1->>'classId' IN (SELECT id FROM mv_class);
  CREATE TEMP TABLE mv_assn ON COMMIT DROP AS
    SELECT e->>0 AS id FROM jsonb_array_elements(st->'feeAssignments') e
    WHERE e->1->>'instituteId' = obm AND e->1->>'studentId' IN (SELECT id FROM mv_student);
  CREATE TEMP TABLE mv_pay ON COMMIT DROP AS
    SELECT e->>0 AS id FROM jsonb_array_elements(st->'feePayments') e
    WHERE e->1->>'instituteId' = obm
      AND (e->1->>'studentId' IN (SELECT id FROM mv_student) OR e->1->>'assignmentId' IN (SELECT id FROM mv_assn));
  CREATE TEMP TABLE mv_txn ON COMMIT DROP AS
    SELECT e->>0 AS id, e->1->>'accountId' AS account_id, e->1->>'direction' AS dir, (e->1->>'amount')::numeric AS amount
    FROM jsonb_array_elements(st->'transactions') e
    WHERE e->1->>'instituteId' = obm AND e->1->>'paymentId' IN (SELECT id FROM mv_pay);

  RAISE NOTICE 'moving % classes, % students, % assignments, % receipts, % transactions',
    (SELECT count(*) FROM mv_class), (SELECT count(*) FROM mv_student), (SELECT count(*) FROM mv_assn),
    (SELECT count(*) FROM mv_pay), (SELECT count(*) FROM mv_txn);

  -- 2) academic years: OPS twin for every OBM year (reuse same-name OPS year)
  CREATE TEMP TABLE ay_map ON COMMIT DROP AS
    SELECT d->>0 AS old_id,
           coalesce((SELECT k2->>0 FROM jsonb_array_elements(st->'academicYears') k2
                     WHERE k2->1->>'instituteId' = ops AND k2->1->>'name' = d->1->>'name' LIMIT 1),
                    (d->>0) || '_ops') AS new_id,
           d AS src
    FROM jsonb_array_elements(st->'academicYears') d WHERE d->1->>'instituteId' = obm;
  st := jsonb_set(st, '{academicYears}', (st->'academicYears') || coalesce((
    SELECT jsonb_agg(jsonb_build_array(new_id, (src->1) || jsonb_build_object('id', new_id, 'instituteId', ops)))
    FROM ay_map WHERE new_id = old_id || '_ops'), '[]'::jsonb));

  -- 3) accounts: OPS copy of every OBM account its receipts touched
  CREATE TEMP TABLE acc_map ON COMMIT DROP AS
    SELECT a.e->>0 AS old_id, (a.e->>0) || '_ops' AS new_id, a.e AS src,
           coalesce((SELECT sum(CASE WHEN t.dir = 'CREDIT' THEN t.amount ELSE -t.amount END)
                     FROM mv_txn t WHERE t.account_id = a.e->>0), 0) AS moved_bal
    FROM jsonb_array_elements(st->'accounts') a(e)
    WHERE a.e->1->>'instituteId' = obm
      AND (a.e->>0 IN (SELECT account_id FROM mv_txn)
           OR a.e->>0 IN (SELECT e->1->>'accountId' FROM jsonb_array_elements(st->'feePayments') e
                          WHERE e->>0 IN (SELECT id FROM mv_pay)));
  st := jsonb_set(st, '{accounts}', (
    SELECT jsonb_agg(CASE WHEN m.old_id IS NULL THEN x.e
             ELSE jsonb_build_array(x.e->0, (x.e->1) || jsonb_build_object(
                    'currentBal', (x.e->1->>'currentBal')::numeric - m.moved_bal)) END ORDER BY x.ord)
    FROM jsonb_array_elements(st->'accounts') WITH ORDINALITY x(e, ord)
    LEFT JOIN acc_map m ON m.old_id = x.e->>0) || coalesce((
    SELECT jsonb_agg(jsonb_build_array(new_id, (src->1) || jsonb_build_object(
             'id', new_id, 'instituteId', ops, 'openingBal', 0, 'currentBal', moved_bal, 'createdAt', now_iso)))
    FROM acc_map), '[]'::jsonb));

  -- 4) re-home every moved record
  FOREACH k IN ARRAY ARRAY['classes','batches','students','feeStructures','feeAssignments','feePayments','transactions'] LOOP
    CONTINUE WHEN st->k IS NULL;
    st := jsonb_set(st, ARRAY[k], coalesce((
      SELECT jsonb_agg(
        CASE WHEN x.e->1->>'instituteId' = obm AND (
               (k = 'classes'        AND x.e->>0 IN (SELECT id FROM mv_class)) OR
               (k IN ('batches','feeStructures') AND x.e->1->>'classId' IN (SELECT id FROM mv_class)) OR
               (k = 'students'       AND x.e->>0 IN (SELECT id FROM mv_student)) OR
               (k = 'feeAssignments' AND x.e->>0 IN (SELECT id FROM mv_assn)) OR
               (k = 'feePayments'    AND x.e->>0 IN (SELECT id FROM mv_pay)) OR
               (k = 'transactions'   AND x.e->>0 IN (SELECT id FROM mv_txn)))
        THEN jsonb_build_array(x.e->0, (x.e->1)
               || jsonb_build_object('instituteId', ops)
               || coalesce((SELECT jsonb_build_object('academicYearId', new_id) FROM ay_map WHERE old_id = x.e->1->>'academicYearId'), '{}')
               || coalesce((SELECT jsonb_build_object('accountId', new_id) FROM acc_map WHERE old_id = x.e->1->>'accountId'), '{}'))
        ELSE x.e END ORDER BY x.ord)
      FROM jsonb_array_elements(st->k) WITH ORDINALITY x(e, ord)), '[]'::jsonb));
  END LOOP;

  -- 5) names + logins
  st := jsonb_set(st, '{institutes}', (
    SELECT jsonb_agg(CASE
      WHEN x.e->>0 = obm THEN jsonb_build_array(x.e->0, (x.e->1) || '{"name":"Om Balak Mandir"}')
      WHEN x.e->>0 = ops THEN jsonb_build_array(x.e->0, (x.e->1) || '{"name":"Om Prathmik Vidya Mandir"}')
      ELSE x.e END ORDER BY x.ord)
    FROM jsonb_array_elements(st->'institutes') WITH ORDINALITY x(e, ord)));
  st := jsonb_set(st, '{users}', (
    SELECT jsonb_agg(CASE
      WHEN lower(x.e->1->>'email') IN ('sambhajimali152@gmail.com','sunilmhaske33@gmail.com','sunilmhaske33@osspmandal.com')
        THEN jsonb_build_array(x.e->0, (x.e->1) || jsonb_build_object('instituteId', ops, 'updatedAt', now_iso))
      WHEN lower(x.e->1->>'email') IN ('ashwinividekar@gmail.com','jawalesurekha494@gmail.com')
        THEN jsonb_build_array(x.e->0, (x.e->1) || jsonb_build_object('instituteId', obm, 'updatedAt', now_iso))
      ELSE x.e END ORDER BY x.ord)
    FROM jsonb_array_elements(st->'users') WITH ORDINALITY x(e, ord)));

  UPDATE ledgerly_app_state SET state = st WHERE id = 'main';
END $$;

COMMIT;

-- verify: students per class per school (OBM = only KG/Nursery, OPS = only 1st-8th)
SELECT i->1->>'code' AS school, c->1->>'name' AS class, count(*) AS students
FROM ledgerly_app_state a,
     jsonb_array_elements(a.state->'students') s,
     jsonb_array_elements(a.state->'classes') c,
     jsonb_array_elements(a.state->'institutes') i
WHERE a.id = 'main' AND c->>0 = s->1->>'classId' AND i->>0 = s->1->>'instituteId'
  AND i->1->>'code' IN ('OBM','OPS')
GROUP BY 1, 2 ORDER BY 1, 2;

-- verify: who logs into which school
SELECT u->1->>'name' AS name, u->1->>'email' AS email, u->1->>'role' AS role, i->1->>'name' AS school
FROM ledgerly_app_state a, jsonb_array_elements(a.state->'users') u
LEFT JOIN LATERAL (SELECT i FROM jsonb_array_elements(a.state->'institutes') i WHERE i->>0 = u->1->>'instituteId') j ON true
WHERE a.id = 'main' AND u->1->>'instituteId' IN (
  SELECT i->>0 FROM jsonb_array_elements(a.state->'institutes') i WHERE i->1->>'code' IN ('OBM','OPS'));
