-- 0044: Reports for every role + daily report emails (varun, 12 Dec 2026: answers 1b 2a 3b 4a 5c 6a 7d 8a 9a 10b).
--   * profiles.email: each person adds their own real address on first login (set_my_email).
--   * report_source(): the one place that decides what a person's reports may contain. The Reports page calls it as the
--     signed-in user; the 8 am / 9 pm email job calls it as the sync admin with p_user = the person being emailed.
--   * report_email_log: one line per email sent or failed (admins read it in Reports > Daily emails).
--   * app_settings 'report_emails': {"mode": "off" | "test" | "on", "test_to": ["varun"]}. Starts in test mode.
--   * log_report_view(): Reports page opens go into Change history, once per person per day.
-- The two pg_cron jobs that call /api/report-emails are added separately (they need a secret kept in Supabase Vault).

alter table profiles add column if not exists email text;
do $$ begin
  alter table profiles add constraint profiles_email_format check (email is null or email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$');
exception when duplicate_object then null; end $$;

create or replace function set_my_email(p_email text) returns text
  language plpgsql security definer set search_path = public as $$
declare v text := nullif(lower(trim(coalesce(p_email, ''))), '');
begin
  if auth.uid() is null then raise exception 'Please sign in again'; end if;
  if v is not null and v !~* '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'That email address does not look right'; end if;
  update profiles set email = v where id = auth.uid();
  return v;
end $$;
revoke all on function set_my_email(text) from public, anon;
grant execute on function set_my_email(text) to authenticated;

-- ---------------------------------------------------------------------------
-- Who may see a candidate, for a given person (same rules as can_see_candidate(), which uses the signed-in user).
-- Keep the two in step.
-- ---------------------------------------------------------------------------
create or replace function can_see_candidate_as(c candidates, p profiles) returns boolean
  language sql stable security definer set search_path = public as $$
  select case
    when p.role in ('admin', 'superadmin') then true
    when p.role = 'hr' then c.assigned_hr = p.username and not c.reapply_review
    when p.role = 'branch' then not c.reapply_review and (
          (c.source = 'walkin' and (c.branch_id = p.branch_id
             or exists (select 1 from branches b where b.id = p.branch_id and b.name = any (c.applied_locations))))
       or (c.source = 'online' and c.interview_at is not null and (c.branch_id = p.branch_id
             or (c.branch_id is null and exists (select 1 from branches b where b.id = p.branch_id and b.name = c.applied_locations[1])))))
    else false end
$$;
revoke all on function can_see_candidate_as(candidates, profiles) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Everything one person's reports are built from, already cut down to what that person may see.
-- No salaries, no exit interview answers, no application answers, no Aadhaar.
-- ---------------------------------------------------------------------------
create or replace function report_source(p_user uuid default null) returns jsonb
  language plpgsql stable security definer set search_path = public as $$
declare
  t profiles;
  v_admin boolean;
  v_store boolean;
  v_stores uuid[];
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if auth.uid() is null then raise exception 'Please sign in again'; end if;
  select * into t from profiles where id = coalesce(p_user, auth.uid());
  if not found then raise exception 'No such login'; end if;
  -- Someone else's reports: only the admin email job. Your own as an admin: only after two-step login, like everything else.
  if (t.id <> auth.uid() or t.role in ('admin', 'superadmin')) and not is_admin() then raise exception 'Admins only'; end if;

  v_admin := t.role in ('admin', 'superadmin');
  v_store := t.role = 'branch';
  v_stores := case
    when v_admin then (select array_agg(id) from branches)
    when t.role = 'hr' then (select coalesce(array_agg(id), '{}') from branches where hr_username = t.username)
    else array[t.branch_id] end;

  return jsonb_build_object(
    'me', jsonb_build_object('id', t.id, 'username', t.username, 'full_name', t.full_name, 'role', t.role, 'branch_id', t.branch_id, 'email', t.email),
    'today', v_today,
    'generated_at', now(),
    'branches', (select coalesce(jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name, 'division', b.division, 'hr', b.hr_username) order by b.name), '[]')
                 from branches b where b.id = any (v_stores)),
    'hrs', (select coalesce(jsonb_agg(p.username order by p.username), '[]') from profiles p
            where v_admin and p.role = 'hr' or (p.role = 'hr' and p.username = t.username)),
    'candidates', (select coalesce(jsonb_agg(
                     to_jsonb(c) - array['form_data', 'access_token', 'aadhaar_check', 'address', 'father_name', 'email', 'marital_status',
                                         'basic_salary', 'allowances', 'proposed_basic', 'proposed_allowances']), '[]')
                   from candidates c where can_see_candidate_as(c, t)),
    'employments', (select coalesce(jsonb_agg(jsonb_build_object(
                       'id', em.id, 'name', e.name, 'joined_on', em.joined_on, 'left_on', em.left_on,
                       'exit_type', em.exit_type, 'exit_reason', case when v_store then null else em.exit_reason end,
                       'positions', (select jsonb_agg(jsonb_build_object('branch_id', ep.branch_id, 'designation', ep.designation,
                                       'from', ep.from_date, 'to', ep.to_date, 'change', ep.change_type) order by ep.from_date, ep.id)
                                     from employee_positions ep where ep.employment_id = em.id))), '[]')
                    from employments em join employees e on e.id = em.employee_id
                    where exists (select 1 from employee_positions ep where ep.employment_id = em.id and ep.branch_id = any (v_stores))),
    'exits', (select coalesce(jsonb_agg(jsonb_build_object(
                 'employment_id', x.employment_id, 'status', x.status, 'kind', x.kind, 'last_day', x.last_day,
                 'interview_status', x.interview_status, 'raised_at', x.raised_at, 'relieved_at', x.relieved_at)), '[]')
              from staff_exits x
              where exists (select 1 from employee_positions ep where ep.employment_id = x.employment_id and ep.branch_id = any (v_stores))),
    'appraisals', (select coalesce(jsonb_agg(jsonb_build_object(
                      'employment_id', a.employment_id, 'status', a.status, 'interview_on', a.interview_on,
                      'proposed_at', a.proposed_at, 'decided_at', a.decided_at)), '[]')
                   from appraisals a
                   where not v_store
                     and exists (select 1 from employee_positions ep where ep.employment_id = a.employment_id and ep.branch_id = any (v_stores))),
    'manpower', (select coalesce(jsonb_agg(jsonb_build_object(
                    'id', m.id, 'branch_id', m.branch_id, 'post', m.post, 'kind', m.kind, 'headcount', m.headcount, 'hired', m.hired,
                    'status', m.status, 'needed_by', m.needed_by, 'created_at', m.created_at, 'approved_at', m.approved_at)), '[]')
                 from manpower_requests m where m.branch_id = any (v_stores)),
    -- Missed work: HR sees their own, admins everyone's, stores none. The candidate's mobile is cut off the name.
    'missed', (select coalesce(jsonb_agg(jsonb_build_object('day', w.day, 'hr', w.hr, 'candidate', regexp_replace(w.candidate, '\s*\(\d+\)\s*$', ''),
                  'task', w.task, 'due_at', w.due_at) order by w.day desc), '[]')
               from missed_work w
               where not v_store and (v_admin or w.hr = t.username) and w.day > v_today - 120),
    'overdue', (select coalesce(jsonb_agg(jsonb_build_object('hr', o.hr, 'candidate_id', o.candidate_id, 'task', o.task, 'due_at', o.due_at)), '[]')
                from overdue_work(v_today) o where not v_store and (v_admin or o.hr = t.username))
  );
end $$;
revoke all on function report_source(uuid) from public, anon;
grant execute on function report_source(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Email log
-- ---------------------------------------------------------------------------
create table if not exists report_email_log (
  id       bigserial primary key,
  day      date not null default (now() at time zone 'Asia/Kolkata')::date,
  slot     text not null check (slot in ('morning', 'evening', 'test')),
  username text not null,
  email    text,
  ok       boolean not null,
  error    text,
  sent_at  timestamptz not null default now()
);
-- One good morning and one good evening email per person per day, even if the job is started twice.
create unique index if not exists report_email_log_once on report_email_log (day, slot, username) where ok and slot <> 'test';
alter table report_email_log enable row level security;
drop policy if exists report_email_log_admin_read on report_email_log;
create policy report_email_log_admin_read on report_email_log for select to authenticated using (is_admin());

create or replace function log_report_email(p_slot text, p_username text, p_email text, p_ok boolean, p_error text) returns void
  language plpgsql security definer set search_path = public as $$
begin
  -- The email job (sync admin) logs everyone; anyone may log a test sent to themselves.
  if not is_admin() and (p_slot <> 'test' or p_username <> (me()).username) then raise exception 'Admins only'; end if;
  insert into report_email_log (slot, username, email, ok, error) values (p_slot, p_username, p_email, p_ok, left(p_error, 500))
  on conflict do nothing;
end $$;
revoke all on function log_report_email(text, text, text, boolean, text) from public, anon;
grant execute on function log_report_email(text, text, text, boolean, text) to authenticated;

insert into app_settings (key, value) values ('report_emails', '{"mode": "test", "test_to": ["varun"]}'::jsonb)
on conflict (key) do nothing;

-- ---------------------------------------------------------------------------
-- Reports page opens, into Change history (once per person per day)
-- ---------------------------------------------------------------------------
create or replace function log_report_view() returns void
  language plpgsql security definer set search_path = public as $$
declare v_me text := (me()).username;
begin
  if v_me is null then return; end if;
  if exists (select 1 from audit_log where actor = v_me and action = 'reports viewed'
             and (at at time zone 'Asia/Kolkata')::date = (now() at time zone 'Asia/Kolkata')::date) then return; end if;
  perform log_change('reports viewed', null, '{}'::jsonb);
end $$;
revoke all on function log_report_view() from public, anon;
grant execute on function log_report_view() to authenticated;

-- CSV download: superadmin only from now on (answer 10b).
create or replace function log_export(p_rows integer) returns void
  language plpgsql security definer set search_path = public as $$
begin
  if not is_super_admin() then raise exception 'superadmin only'; end if;
  perform log_change('candidates exported', null, jsonb_build_object('rows', p_rows));
end $$;
