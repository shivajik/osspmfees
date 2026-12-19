-- =============================================================================
-- READ-ONLY health check of the money data. Changes nothing — safe to run any time.
-- Run each query in the Supabase SQL editor; every query should return 0 rows
-- except 2) which only explains 1).
-- Reads the split format (ledgerly_app_parts): map entries are [id, value, position].
-- =============================================================================

-- 1) Accounts whose saved balance differs from opening + credits − debits.
with p as (
  select split_part(pt.id, '#', 1) as coll, item->>0 as id, item->1 as v
  from ledgerly_app_parts pt, jsonb_array_elements(pt.data) item
  where split_part(pt.id, '#', 1) in ('accounts', 'transactions', 'institutes')
),
acc as (select id, v from p where coll = 'accounts'),
tx  as (select v from p where coll = 'transactions')
select (select i.v->>'name' from p i where i.coll = 'institutes' and i.id = acc.v->>'instituteId') as school,
       acc.v->>'name' as account, acc.v->>'type' as type,
       (acc.v->>'currentBal')::numeric as saved_balance,
       (acc.v->>'openingBal')::numeric + coalesce(sum(case when tx.v->>'direction' = 'CREDIT'
             then (tx.v->>'amount')::numeric else -(tx.v->>'amount')::numeric end), 0) as entries_total,
       (acc.v->>'currentBal')::numeric - (acc.v->>'openingBal')::numeric - coalesce(sum(case when tx.v->>'direction' = 'CREDIT'
             then (tx.v->>'amount')::numeric else -(tx.v->>'amount')::numeric end), 0) as difference
from acc left join tx on tx.v->>'accountId' = acc.id
group by acc.id, acc.v
having (acc.v->>'currentBal')::numeric - (acc.v->>'openingBal')::numeric - coalesce(sum(case when tx.v->>'direction' = 'CREDIT'
             then (tx.v->>'amount')::numeric else -(tx.v->>'amount')::numeric end), 0) <> 0
order by school, account;

-- 2) The cause: expense edits that were recorded as ₹0 entries (old bug).
--    Old → new amount is in the reference; the account lost (new − old) unrecorded.
with p as (
  select split_part(pt.id, '#', 1) as coll, item->>0 as id, item->1 as v
  from ledgerly_app_parts pt, jsonb_array_elements(pt.data) item
  where split_part(pt.id, '#', 1) in ('accounts', 'transactions', 'institutes')
)
select (select i.v->>'name' from p i where i.coll = 'institutes' and i.id = t.v->>'instituteId') as school,
       (select a.v->>'name' from p a where a.coll = 'accounts' and a.id = t.v->>'accountId') as account,
       left(t.v->>'createdAt', 16) as edited_at, t.v->>'reference' as reference
from p t
where t.coll = 'transactions' and (t.v->>'amount')::numeric = 0 and t.v->>'reference' like '%edited (%'
order by edited_at;

-- 3) Students whose "paid" total differs from their active receipts (amount + discount).
with p as (
  select split_part(pt.id, '#', 1) as coll, item->>0 as id, item->1 as v
  from ledgerly_app_parts pt, jsonb_array_elements(pt.data) item
  where split_part(pt.id, '#', 1) in ('feeAssignments', 'feePayments', 'students', 'institutes')
),
pay as (
  select v->>'assignmentId' as aid,
         sum((v->>'amount')::numeric + coalesce((v->>'discount')::numeric, 0)) as settled
  from p where coll = 'feePayments' and v->>'voidedAt' is null
  group by 1
)
select (select i.v->>'name' from p i where i.coll = 'institutes' and i.id = a.v->>'instituteId') as school,
       (select s.v->>'name' from p s where s.coll = 'students' and s.id = a.v->>'studentId') as student,
       (a.v->>'totalPaid')::numeric as saved_paid, coalesce(pay.settled, 0) as receipts_total
from p a left join pay on pay.aid = a.id
where a.coll = 'feeAssignments' and (a.v->>'totalPaid')::numeric <> coalesce(pay.settled, 0)
order by school, student;

-- 4) Receipts whose money is missing from, or doubled in, the cash/bank book.
--    Active receipt: credits − debits must equal its amount. Reversed: must net to 0.
with p as (
  select split_part(pt.id, '#', 1) as coll, item->>0 as id, item->1 as v
  from ledgerly_app_parts pt, jsonb_array_elements(pt.data) item
  where split_part(pt.id, '#', 1) in ('feePayments', 'transactions', 'institutes')
),
net as (
  select v->>'paymentId' as pid,
         sum(case when v->>'direction' = 'CREDIT' then (v->>'amount')::numeric else -(v->>'amount')::numeric end) as net
  from p where coll = 'transactions' and v->>'paymentId' is not null
  group by 1
)
select (select i.v->>'name' from p i where i.coll = 'institutes' and i.id = r.v->>'instituteId') as school,
       r.v->>'receiptNo' as receipt, (r.v->>'amount')::numeric as amount,
       case when r.v->>'voidedAt' is null then 'active' else 'reversed' end as status,
       coalesce(net.net, 0) as in_ledger
from p r left join net on net.pid = r.id
where r.coll = 'feePayments'
  and coalesce(net.net, 0) <> case when r.v->>'voidedAt' is null then (r.v->>'amount')::numeric else 0 end
order by school, receipt;

-- 5) Expenses whose cash/bank entries don't add up to the expense amount.
with p as (
  select split_part(pt.id, '#', 1) as coll, item->>0 as id, item->1 as v
  from ledgerly_app_parts pt, jsonb_array_elements(pt.data) item
  where split_part(pt.id, '#', 1) in ('expenses', 'transactions', 'institutes')
),
net as (
  select v->>'expenseId' as eid,
         sum(case when v->>'direction' = 'DEBIT' then (v->>'amount')::numeric else -(v->>'amount')::numeric end) as net
  from p where coll = 'transactions' and v->>'expenseId' is not null
  group by 1
)
select (select i.v->>'name' from p i where i.coll = 'institutes' and i.id = e.v->>'instituteId') as school,
       e.v->>'voucherNo' as voucher, e.v->>'description' as description,
       (e.v->>'amount')::numeric as expense_amount, coalesce(net.net, 0) as in_ledger
from p e left join net on net.eid = e.id
where e.coll = 'expenses' and e.v->>'accountId' is not null
  and coalesce(net.net, 0) <> (e.v->>'amount')::numeric
order by school, voucher;
