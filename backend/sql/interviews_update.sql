-- Lets students change their own interviews in the `interviews` table.
--
-- Why: from 3.2 on, the backend adds redone answers, questioned marks and late
-- summaries to an interview that is already saved. With row-level security on, the
-- database refuses that until a rule allows it.
--
-- When: any time, before or after you deploy backend 3.2. It is only needed when
-- row-level security is on (see interviews_rls.sql), and does no harm when it is off.
--
-- Without it: everything else works. Students still see their new score or the reply,
-- with a line saying that it is not stored on their account.
--
-- How: Supabase dashboard > SQL Editor. Safe to run twice. Changes no interview.

begin;

drop policy if exists "Students update their own interviews" on public.interviews;

-- "using" = which rows may be changed, "with check" = whose they must be afterwards,
-- so an interview can never be moved to another student.
create policy "Students update their own interviews"
on public.interviews for update
to authenticated
using (auth.uid()::text = user_id::text)
with check (auth.uid()::text = user_id::text);

commit;


-- CHECK. Expected: one row, with cmd = UPDATE and a condition in both columns.
select policyname, permissive, roles, cmd, qual as can_change_rows_where, with_check as must_still_match
from pg_policies
where schemaname = 'public' and tablename = 'interviews' and cmd = 'UPDATE';
-- An update also needs the rule "Students read their own interviews" from interviews_rls.sql.
-- Then redo one answer in the app, reload the page, and see that the redo is still there.


-- UNDO. Redone answers that are stored already stay:

-- drop policy "Students update their own interviews" on public.interviews;
