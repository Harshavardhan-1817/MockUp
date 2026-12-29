-- Row-level security for the `interviews` table.
--
-- Why: the website contains the public Supabase key. Without row-level security,
-- anyone can use that key to read or change every student's interviews.
--
-- How: Supabase dashboard > SQL Editor. Run one step at a time, in this order.
-- Nothing here deletes or changes any interview.
--
--   BEFORE backend 3.0 goes live:
--     Step 1  look at what is there
--     Step 2  allow students their own rows
--   AFTER backend 3.0 is live:
--     Step 3  drop the old, broad policies
--     Step 4  turn row-level security on
--     Step 5  check
--
-- Why this order: from 3.0 on, the backend reads and saves as the signed-in
-- student. If row-level security is already on and no policy allows that, 3.0
-- cannot read or save anything, so step 2 comes first. An older backend is not
-- signed in as the student, so steps 3 and 4 would break it: they come last.


-- ---------------------------------------------------------------------------
-- STEP 1 (before). Look at what is there now. Changes nothing.
-- ---------------------------------------------------------------------------
-- Run the two queries one after the other: the editor shows only the last result.

-- Is row-level security already on? (true / false)
select relname as table_name, relrowsecurity as rls_enabled
from pg_class
where oid = 'public.interviews'::regclass;

-- Which policies exist? Save this list: you need it for step 3 and to undo step 3.
select policyname, permissive, roles, cmd, qual as can_see_rows_where, with_check as can_add_rows_where
from pg_policies
where schemaname = 'public' and tablename = 'interviews';

-- rls_enabled = true:  you must run step 2 before you deploy backend 3.0.
-- rls_enabled = false: run step 2 now as well. It has no effect until step 4.
-- A policy that says RESTRICTIVE under "permissive" limits all the others. Check
-- that it also lets signed-in students read and add their own rows.


-- ---------------------------------------------------------------------------
-- STEP 2 (before). Allow signed-in students to read and add their own rows
-- ---------------------------------------------------------------------------
-- Safe while the old backend is running: a new policy only allows more, it never
-- takes anything away. Safe to run twice.
begin;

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

-- There is no delete policy on purpose: the app never deletes an interview. The rule for
-- changing one (redone answers, from backend 3.2 on) is in interviews_update.sql.

commit;

-- Now deploy backend 3.0. It is live when its address shows "version": "3.0".
-- Finish one interview in the app and see it on the dashboard before you go on.


-- ---------------------------------------------------------------------------
-- STEP 3 (after 3.0 is live). Drop the old policies  *** IMPORTANT ***
-- ---------------------------------------------------------------------------
-- Policies ADD UP: a row is visible if ANY policy allows it. One old, broad policy
-- (such as "Enable read access for all users", where the condition is just `true`)
-- keeps everything open, whatever step 2 added. So every policy from the list in
-- step 1 has to go, except the "Students ..." ones: two from step 2, and a third if you
-- ran interviews_update.sql. Write one line per policy, with its exact name, and remove
-- the two dashes in front:

-- drop policy "Enable read access for all users" on public.interviews;
-- drop policy "Enable insert for all users" on public.interviews;


-- ---------------------------------------------------------------------------
-- STEP 4 (after 3.0 is live). Turn row-level security on
-- ---------------------------------------------------------------------------
-- Does nothing if it was on already.

alter table public.interviews enable row level security;


-- ---------------------------------------------------------------------------
-- STEP 5. Check
-- ---------------------------------------------------------------------------
-- Run both queries from step 1 again. Expected: rls_enabled = true, and exactly the
-- two policies from step 2, plus "Students update their own interviews" if you ran
-- interviews_update.sql. Then finish one interview in the app and open the
-- dashboard: the new interview must be there, along with the older ones.


-- ---------------------------------------------------------------------------
-- UNDO. If saving or the dashboard stops working
-- ---------------------------------------------------------------------------
-- After step 4, if step 1 said rls_enabled = false. This makes the table open again:

-- alter table public.interviews disable row level security;

-- After step 3, if step 1 said rls_enabled = true: leave it on, and create the old
-- policies again from the list you saved in step 1.
