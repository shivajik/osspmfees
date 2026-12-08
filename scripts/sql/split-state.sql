-- =============================================================================
-- Faster saves: store the app data in parts instead of one big JSON value.
--
-- Run this once in the Supabase SQL editor. It is safe to run again.
-- Until it is run, the app keeps saving the old way; nothing changes.
--
-- After it is run, the next save moves the data into ledgerly_app_parts and
-- from then on every save uploads only the parts that changed.
--
-- To go back to the old single-row format at any time:
--     select ledgerly_flatten();
-- =============================================================================

-- A copy of the current data before anything changes (kept, never touched again).
create table if not exists ledgerly_app_state_backup as
  select now() as taken_at, * from ledgerly_app_state where false;
insert into ledgerly_app_state_backup select now(), * from ledgerly_app_state where id = 'main';

create table if not exists ledgerly_app_parts (
  id         text primary key,
  data       jsonb not null,
  hash       text not null,
  updated_at timestamptz not null default now()
);
alter table ledgerly_app_parts enable row level security;
grant all on ledgerly_app_parts to service_role;

-- Saves the changed parts and the new header in one transaction, but only if
-- nobody else saved since `expected_rev` (returns false then; nothing written).
create or replace function ledgerly_save(expected_rev text, header jsonb, parts jsonb)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  cur text;
  k   text;
  v   jsonb;
begin
  select state->>'rev' into cur from ledgerly_app_state where id = 'main' for update;
  if not found then
    insert into ledgerly_app_state (id, state) values ('main', header);
  elsif cur is distinct from expected_rev then
    return false;
  end if;

  for k, v in select * from jsonb_each(parts) loop
    insert into ledgerly_app_parts (id, data, hash) values (k, v->'data', v->>'hash')
    on conflict (id) do update set data = excluded.data, hash = excluded.hash, updated_at = now();
  end loop;

  update ledgerly_app_state set state = header where id = 'main';
  -- The small row other app instances poll to notice a save.
  insert into ledgerly_app_state (id, state) values ('rev', jsonb_build_object('rev', header->>'rev'))
  on conflict (id) do update set state = excluded.state;
  return true;
end;
$$;

-- Puts all the data back into the single 'main' row (the old format).
-- Run this before any hand-written SQL that edits ledgerly_app_state.state,
-- in the same run:   begin; select ledgerly_flatten(); <your sql>; commit;
-- The app keeps working on the flat row and moves back to parts on its next save.
create or replace function ledgerly_flatten()
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  h     jsonb;
  st    jsonb;
  coll  text;
  p     record;
  items jsonb;
begin
  select state into h from ledgerly_app_state where id = 'main' for update;
  if h is null then return 'no data'; end if;
  if coalesce(h->>'format', '1') <> '2' then return 'already flat'; end if;

  insert into ledgerly_app_state_backup select now(), * from ledgerly_app_state where id = 'main';

  st := h - 'parts' - 'format';
  for coll in
    select distinct split_part(key, '#', 1) from jsonb_object_keys(h->'parts') as key
  loop
    -- Map entries are stored as [key, value, position]; arrays as [value, createdAt, id].
    select coalesce(jsonb_agg(
             case when jsonb_typeof(item->2) = 'number'
                  then jsonb_build_array(item->0, item->1)
                  else item->0 end
             order by
               case when jsonb_typeof(item->2) = 'number' then (item->>2)::numeric end asc,
               case when jsonb_typeof(item->2) <> 'number' then item->>1 end desc,
               case when jsonb_typeof(item->2) <> 'number' then item->>2 end asc
           ), '[]'::jsonb)
      into items
      from ledgerly_app_parts pt, jsonb_array_elements(pt.data) as item
     where pt.id = coll or pt.id like coll || '#%';
    st := jsonb_set(st, array[coll], items);
  end loop;

  st := jsonb_set(st, '{rev}', to_jsonb('flat-' || floor(extract(epoch from clock_timestamp()) * 1000)::text));
  update ledgerly_app_state set state = st where id = 'main';
  insert into ledgerly_app_state (id, state) values ('rev', jsonb_build_object('rev', st->>'rev'))
  on conflict (id) do update set state = excluded.state;
  return 'flattened';
end;
$$;

revoke all on function ledgerly_save(text, jsonb, jsonb) from public, anon, authenticated;
revoke all on function ledgerly_flatten() from public, anon, authenticated;
grant execute on function ledgerly_save(text, jsonb, jsonb) to service_role;
grant execute on function ledgerly_flatten() to service_role;

-- Let the Data API see the new function and table right away.
notify pgrst, 'reload schema';
