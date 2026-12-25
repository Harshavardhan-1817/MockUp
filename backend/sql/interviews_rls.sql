-- Row-level security for the `interviews` table.
--
-- Why: the website contains the public Supabase key. Without row-level security,
-- anyone can use that key to read or change every student's interviews.
--
-- When: run this only AFTER backend 3.0 is live. From 3.0 on, the backend reads
-- and saves as the signed-in student. An older backend does not, so its saves
-- would fail and its history would be empty.
--
-- How: Supabase dashboard > SQL Editor. Run step 1 on its own and read the
-- result. Then run steps 2 to 4. Nothing here deletes or changes any interview.


-- ---------------------------------------------------------------------------
-- STEP 1. Look at what is there now (changes nothing)
-- ---------------------------------------------------------------------------

-- Is row-level security already on? (true / false)
select relname as table_name, relrowsecurity as rls_enabled
from pg_class
where oid = 'public.interviews'::regclass;

-- Which policies exist? Save this list: you need it if you want to undo step 2.
select policyname, permissive, roles, cmd, qual as can_see_rows_where, with_check as can_add_rows_where
from pg_policies
where schemaname = 'public' and tablename = 'interviews';


-- ---------------------------------------------------------------------------
-- STEP 2. Drop the old policies  *** IMPORTANT ***
-- ---------------------------------------------------------------------------
-- Policies ADD UP: a row is visible if ANY policy allows it. One old, broad policy
-- (such as "Enable read access for all users", where the condition is just `true`)
-- keeps everything open, whatever is added below. So every policy from the list in
-- step 1 has to go. Write one line per policy, with its exact name, and remove the
-- two dashes in front:

-- drop policy "Enable read access for all users" on public.interviews;
-- drop policy "Enable insert for all users" on public.interviews;


-- ---------------------------------------------------------------------------
-- STEP 3. Turn it on and allow students their own rows only
-- ---------------------------------------------------------------------------
begin;

alter table public.interviews enable row level security;

-- Makes this script safe to run twice.
drop policy if exists "Students read their own interviews" on public.interviews;
drop policy if exists "Students save their own interviews" on public.interviews;

-- ::text on both sides works whether user_id is a uuid or a text column.
create policy "Students read their own interviews"
on public.interviews for select
to authenticated
using (auth.uid()::text = user_id::text);

create policy "Students save their own interviews"
on public.interviews for insert
to authenticated
with check (auth.uid()::text = user_id::text);

-- There is no update or delete policy on purpose: the app does neither, so
-- neither is allowed.

commit;


-- ---------------------------------------------------------------------------
-- STEP 4. Check
-- ---------------------------------------------------------------------------
-- Run both queries from step 1 again. Expected: rls_enabled = true, and exactly the
-- two policies above. Then finish one interview in the app and open the dashboard:
-- the new interview must be there, along with the older ones.


-- ---------------------------------------------------------------------------
-- UNDO. If saving or the dashboard stops working
-- ---------------------------------------------------------------------------
-- This makes the table open again, as it was if step 1 said rls_enabled = false:

-- alter table public.interviews disable row level security;

-- If step 1 said rls_enabled = true, leave it on. Instead, remove the two new policies
-- and create the old ones again from the list you saved in step 1:

-- drop policy "Students read their own interviews" on public.interviews;
-- drop policy "Students save their own interviews" on public.interviews;
