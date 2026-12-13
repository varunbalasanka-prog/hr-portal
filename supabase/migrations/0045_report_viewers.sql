-- 0045: Report-only logins ("viewer"), added by the super admin (varun, 13 Dec 2026: answers 1b 2c 3b 4a 5b 6a).
--   1b  each viewer sees only the stores the super admin picks for them (profiles.report_branches)
--   2c  only the Overview tab of Reports, nothing else in the portal
--   3b  daily email at 8:00 am only (no 9 pm email)
--   4a  no CSV download
--   5b  counts only: no names, no mobiles, nothing to click through to people
--   6a  only the super admin adds, changes, resets or removes viewer logins
-- A viewer sees nothing in any table: every can_see_* helper already answers "no" for a role it doesn't know.
-- 'viewer' is compared as text below because a new enum value can't be used in the same transaction that adds it.

alter type user_role add value if not exists 'viewer';

alter table profiles add column if not exists report_branches uuid[];

-- ---------------------------------------------------------------------------
-- Nobody changes their own store or their own report stores. Before this, the self-update policy only pinned the
-- role, so a store login could have pointed its own branch_id at another store.
-- ---------------------------------------------------------------------------
create or replace function profiles_guard() returns trigger
  language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then return new; end if;  -- SQL editor, migrations
  if new.branch_id is distinct from old.branch_id and not is_admin() then
    raise exception 'Only an admin can change which store a login belongs to';
  end if;
  if new.report_branches is distinct from old.report_branches and not is_super_admin() then
    raise exception 'Only the super admin can change which stores a report viewer sees';
  end if;
  return new;
end $$;
drop trigger if exists profiles_guard on profiles;
create trigger profiles_guard before update on profiles for each row execute function profiles_guard();

-- ---------------------------------------------------------------------------
-- Adding and changing viewers (super admin only)
-- ---------------------------------------------------------------------------
create or replace function admin_create_viewer(p_username text, p_full_name text, p_email text, p_password text, p_branches uuid[])
  returns uuid language plpgsql security definer set search_path = public, extensions as $$
declare uid uuid; v_branches uuid[];
begin
  if not is_super_admin() then raise exception 'Only the super admin can add report viewers'; end if;
  v_branches := array(select id from branches where id = any (coalesce(p_branches, '{}')) order by name);
  if cardinality(v_branches) = 0 then raise exception 'Pick at least one store'; end if;
  if length(p_password) < 8 then raise exception 'password must be at least 8 characters'; end if;
  if exists (select 1 from profiles where lower(username) = lower(trim(p_username))) or exists (select 1 from auth.users where email = lower(p_email)) then
    raise exception 'that username is already taken';
  end if;
  uid := create_staff_user(lower(trim(p_username)), trim(p_full_name), 'viewer'::text::user_role, null, p_email, p_password);
  update profiles set report_branches = v_branches where id = uid;
  return uid;
end $$;
revoke all on function admin_create_viewer(text, text, text, text, uuid[]) from public, anon;
grant execute on function admin_create_viewer(text, text, text, text, uuid[]) to authenticated;

create or replace function set_viewer_stores(p_user uuid, p_branches uuid[]) returns void
  language plpgsql security definer set search_path = public as $$
declare t profiles; v_branches uuid[];
begin
  if not is_super_admin() then raise exception 'Only the super admin can change report viewers'; end if;
  select * into t from profiles where id = p_user;
  if not found or t.role::text <> 'viewer' then raise exception 'That login is not a report viewer'; end if;
  v_branches := array(select id from branches where id = any (coalesce(p_branches, '{}')) order by name);
  if cardinality(v_branches) = 0 then raise exception 'Pick at least one store'; end if;
  update profiles set report_branches = v_branches where id = p_user;
  perform log_change('report viewer stores changed', t.username,
    jsonb_build_object('stores', (select jsonb_agg(name order by name) from branches where id = any (v_branches))));
end $$;
revoke all on function set_viewer_stores(uuid, uuid[]) from public, anon;
grant execute on function set_viewer_stores(uuid, uuid[]) to authenticated;

-- Admins keep managing HR and store logins; viewers are the super admin's, like admin logins.
create or replace function admin_create_user(p_username text, p_full_name text, p_role user_role, p_branch uuid, p_email text, p_password text)
  returns uuid language plpgsql security definer set search_path = public, extensions as $$
declare uid uuid;
begin
  if not is_admin() then raise exception 'admin only'; end if;
  if p_role::text = 'viewer' then raise exception 'Add report viewers with "Add report viewer"'; end if;
  if p_role in ('admin', 'superadmin') and not is_super_admin() then raise exception 'only the super admin can create admins'; end if;
  if p_role = 'branch' and p_branch is null then raise exception 'a store login needs a store'; end if;
  if length(p_password) < 8 then raise exception 'password must be at least 8 characters'; end if;
  if exists (select 1 from profiles where lower(username) = lower(trim(p_username))) or exists (select 1 from auth.users where email = lower(p_email)) then
    raise exception 'that username is already taken';
  end if;
  uid := create_staff_user(lower(trim(p_username)), trim(p_full_name), p_role, case when p_role = 'branch' then p_branch end, p_email, p_password);
  return uid;
end $$;

create or replace function admin_delete_user(p_user uuid) returns void
  language plpgsql security definer set search_path = public as $$
declare t profiles;
begin
  if not is_admin() then raise exception 'admin only'; end if;
  if p_user = auth.uid() then raise exception 'you cannot remove your own login'; end if;
  select * into t from profiles where id = p_user;
  if not found then raise exception 'user not found'; end if;
  if t.role in ('admin', 'superadmin') and not is_super_admin() then raise exception 'only the super admin can remove an admin'; end if;
  if t.role::text = 'viewer' and not is_super_admin() then raise exception 'only the super admin can remove a report viewer'; end if;
  if t.role = 'superadmin' and (select count(*) from profiles where role = 'superadmin') = 1 then raise exception 'keep at least one super admin'; end if;
  delete from auth.users where id = p_user;  -- the profile row goes with it (logged by its trigger)
end $$;

create or replace function admin_set_password(p_user uuid, p_password text) returns void
  language plpgsql security definer set search_path = public, extensions as $$
declare t profiles;
begin
  if not is_admin() then raise exception 'admin only'; end if;
  select * into t from profiles where id = p_user;
  if not found then raise exception 'user not found'; end if;
  if t.role in ('admin', 'superadmin') and not is_super_admin() and p_user <> auth.uid() then
    raise exception 'only the super admin can reset an admin password';
  end if;
  if t.role::text = 'viewer' and not is_super_admin() then raise exception 'only the super admin can reset a report viewer password'; end if;
  if length(p_password) < 8 then raise exception 'password must be at least 8 characters'; end if;
  update auth.users set encrypted_password = extensions.crypt(p_password, extensions.gen_salt('bf')), updated_at = now()
  where id = p_user;
  perform log_change('password reset', t.username, null);
end $$;

-- ---------------------------------------------------------------------------
-- report_source: same as 0044, plus viewers. A viewer's data is cut to bare counts material: for applicants only
-- dates, store and walk-in/online; for staff only joining/leaving dates and store. No names, no mobiles, no HR work.
-- ---------------------------------------------------------------------------
create or replace function report_source(p_user uuid default null) returns jsonb
  language plpgsql stable security definer set search_path = public as $$
declare
  t profiles;
  v_admin boolean;
  v_store boolean;
  v_viewer boolean;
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
  v_viewer := t.role::text = 'viewer';
  v_stores := case
    when v_admin then (select array_agg(id) from branches)
    when t.role = 'hr' then (select coalesce(array_agg(id), '{}') from branches where hr_username = t.username)
    when v_viewer then array(select id from branches where id = any (coalesce(t.report_branches, '{}')))
    else array[t.branch_id] end;

  if v_viewer then
    return jsonb_build_object(
      'me', jsonb_build_object('id', t.id, 'username', t.username, 'full_name', t.full_name, 'role', t.role, 'branch_id', null, 'email', t.email),
      'today', v_today,
      'generated_at', now(),
      'branches', (select coalesce(jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name, 'division', b.division, 'hr', null) order by b.name), '[]')
                   from branches b where b.id = any (v_stores)),
      'hrs', '[]'::jsonb,
      'candidates', (select coalesce(jsonb_agg(jsonb_build_object(
                       'id', c.id, 'branch_id', c.branch_id, 'applied_locations', c.applied_locations[1:1], 'source', c.source,
                       'received_at', c.received_at, 'interview_at', c.interview_at, 'actual_joining_date', c.actual_joining_date,
                       'rejected_at', c.rejected_at)), '[]')
                     from candidates c
                     where not c.reapply_review
                       and (c.branch_id = any (v_stores)
                            or (c.branch_id is null and exists (select 1 from branches b where b.id = any (v_stores) and b.name = c.applied_locations[1])))),
      'employments', (select coalesce(jsonb_agg(jsonb_build_object(
                         'id', em.id, 'name', null, 'joined_on', em.joined_on, 'left_on', em.left_on, 'exit_type', null, 'exit_reason', null,
                         'positions', (select jsonb_agg(jsonb_build_object('branch_id', ep.branch_id, 'designation', null,
                                         'from', ep.from_date, 'to', ep.to_date, 'change', ep.change_type) order by ep.from_date, ep.id)
                                       from employee_positions ep where ep.employment_id = em.id))), '[]')
                      from employments em
                      where exists (select 1 from employee_positions ep where ep.employment_id = em.id and ep.branch_id = any (v_stores))),
      'exits', '[]'::jsonb, 'appraisals', '[]'::jsonb, 'manpower', '[]'::jsonb, 'missed', '[]'::jsonb, 'overdue', '[]'::jsonb
    );
  end if;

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
