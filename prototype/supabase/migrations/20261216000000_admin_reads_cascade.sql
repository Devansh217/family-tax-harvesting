-- The log of admin reads goes with the family's account (#230). Before this, the `family` function deleted the account
-- and then the log in a second step; if that step failed, the log stayed with no account and nothing removed it.
-- Tying the log to the account deletes both in one database step. `admin_user_id` stays free: an admin who leaves
-- doesn't erase the record of what they read.
delete from public.admin_reads r
  where not exists (select 1 from auth.users u where u.id = r.family_user_id);

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'admin_reads_family_user_id_fkey') then
    alter table public.admin_reads
      add constraint admin_reads_family_user_id_fkey
      foreign key (family_user_id) references auth.users (id) on delete cascade;
  end if;
end $$;
