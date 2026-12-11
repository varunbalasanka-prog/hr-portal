-- 0043 Age review: applicants outside the age range wait for HR to Allow or Reject (walk-ins and online).
-- 1. candidates.age_review ('under' / 'over' while waiting, null once decided) and age_at_apply.
-- 2. upper_age_limit(): the admin's upper limit (app_settings 'walkin_warn_age'; 0 or blank = off; not set = 40).
-- 3. Only HR or admins (not store logins) can decide an age review.
-- 4. candidates.rejected_at: when someone was last rejected, so the polite "not taking forward" SMS shows up for
--    new rejections only (old rejections are not flooded into the SMS list).
-- 5. submit_application(): online applicants under the minimum or over the upper limit are saved with age_review set.
-- Safe to run more than once.

alter table candidates add column if not exists age_review text check (age_review in ('under', 'over'));
alter table candidates add column if not exists age_at_apply int;
alter table candidates add column if not exists rejected_at timestamptz;
create index if not exists candidates_age_review on candidates (age_review) where age_review is not null;

create or replace function upper_age_limit() returns int
  language sql stable security definer set search_path = public as $$
  select case when not exists (select 1 from app_settings where key = 'walkin_warn_age') then 40
              else nullif((select case when jsonb_typeof(value) = 'number' then (value #>> '{}')::int end
                           from app_settings where key = 'walkin_warn_age'), 0) end
$$;
revoke all on function upper_age_limit() from public;
grant execute on function upper_age_limit() to authenticated;

create or replace function candidates_guard_age_review() returns trigger
  language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or current_setting('app.trusted', true) = 'on' or is_admin() then return new; end if;
  if is_store() and (new.age_review is distinct from old.age_review or new.age_at_apply is distinct from old.age_at_apply) then
    raise exception 'Only HR or an admin can decide an age review';
  end if;
  return new;
end $$;
revoke all on function candidates_guard_age_review() from public, anon, authenticated;
drop trigger if exists candidates_guard_age_review on candidates;
create trigger candidates_guard_age_review before update on candidates for each row execute function candidates_guard_age_review();

-- Rejected by the company (screening or interview): stamp the time. Reopened: cleared.
create or replace function candidates_rejected_at() returns trigger
  language plpgsql set search_path = public as $$
begin
  if new.pipeline_status in ('Screening Rejected', 'Not Selected - Not Suitable') then
    if tg_op = 'INSERT' or old.pipeline_status is distinct from new.pipeline_status
       or old.rejection_reason is distinct from new.rejection_reason then
      new.rejected_at := now();
    end if;
  else
    new.rejected_at := null;
  end if;
  return new;
end $$;
drop trigger if exists candidates_rejected_at on candidates;
create trigger candidates_rejected_at before insert or update on candidates for each row execute function candidates_rejected_at();

create or replace function submit_application(p jsonb, p_secret text) returns jsonb
  language plpgsql security definer set search_path = public as $$
declare
  b branches;
  c candidates;
  v_mobile text := right(regexp_replace(coalesce(p ->> 'mobile', ''), '\D', '', 'g'), 10);
  v_name text := left(trim(coalesce(p ->> 'name', '')), 120);
  v_post text := left(trim(coalesce(p ->> 'post', '')), 120);
  v_folder uuid := nullif(p ->> 'folder', '')::uuid;
  v_form jsonb := coalesce(p -> 'form_data', '{}');
  v_consent text := nullif(left(trim(coalesce(p ->> 'consent_version', '')), 40), '');
  v_ref text := 'BAL-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 6));
  v_src text := nullif(left(lower(regexp_replace(coalesce(p ->> 'source_channel', ''), '[^a-zA-Z0-9_-]', '', 'g')), 40), '');
  v_ref_by text := nullif(left(trim(coalesce(p ->> 'referred_by', '')), 120), '');
  v_review boolean;
  v_existing boolean;
  k text;
  -- Age (0043): the portal's server works out the applicant's age from the form and sends it with the question's
  -- minimum age. Under the minimum, or over the admin's upper limit, the person is saved but waits in Age review.
  v_age int := case when coalesce(p ->> 'age', '') ~ '^[0-9]{1,3}$' then (p ->> 'age')::int end;
  v_min int := case when coalesce(p ->> 'min_age', '') ~ '^[0-9]{1,3}$' then (p ->> 'min_age')::int end;
  v_max int := upper_age_limit();
  v_age_review text;
begin
  if not private.server_ok(p_secret) then return jsonb_build_object('status', 'forbidden'); end if;
  if v_mobile !~ '^[6-9][0-9]{9}$' then return jsonb_build_object('status', 'bad_mobile'); end if;
  if v_name = '' or v_post = '' then return jsonb_build_object('status', 'missing'); end if;
  if v_consent is null then return jsonb_build_object('status', 'no_consent'); end if;
  if length(v_form::text) > 20000 then return jsonb_build_object('status', 'too_big'); end if;
  select * into b from branches where id = nullif(p ->> 'branch_id', '')::uuid;
  if not found then return jsonb_build_object('status', 'bad_branch'); end if;
  if not coalesce((select (value -> b.id::text) ? v_post from app_settings where key = 'branch_posts'), false) then
    return jsonb_build_object('status', 'bad_post');
  end if;
  if (select count(*) from applications a join candidates x on x.id = a.candidate_id
      where x.mobile = v_mobile and a.submitted_at > now() - interval '1 day') >= 3 then
    return jsonb_build_object('status', 'too_many');
  end if;
  if v_folder is not null and not exists (select 1 from upload_folders where folder = v_folder and used_at is null) then
    return jsonb_build_object('status', 'bad_file');
  end if;
  for k in select key from jsonb_each_text(v_form) where value like 'app-file:%' loop
    if v_folder is null or (v_form ->> k) not like 'app-file:' || v_folder::text || '/%' then
      return jsonb_build_object('status', 'bad_file');
    end if;
  end loop;

  select * into c from candidates where mobile = v_mobile;
  v_existing := found;
  if v_existing and is_blacklisted(c) and not needs_reapply_review(c) then return jsonb_build_object('status', 'on_record'); end if;
  if v_folder is not null then update upload_folders set used_at = now() where folder = v_folder; end if;

  if v_existing then
    v_review := needs_reapply_review(c) or c.reapply_review;
    perform set_config('app.trusted', 'on', true);
    update candidates set
      posts = case when v_post = any (posts) then posts else posts || v_post end,
      applied_locations = case when b.name = any (applied_locations) then applied_locations else applied_locations || b.name end,
      consent_version = v_consent, consented_at = now(),
      source_channel = coalesce(source_channel, v_src), referred_by = coalesce(referred_by, v_ref_by),
      reapply_review = v_review, reapply_at = case when v_review then now() else reapply_at end
    where id = c.id;
    insert into applications (ref, candidate_id, post, branch_id, form_data, folder, consent_version, source_channel, referred_by)
    values (v_ref, c.id, v_post, b.id, v_form, v_folder, v_consent, v_src, v_ref_by);
    if v_review then
      perform notify_admins('HR Portal', 'Re-Apply folder: ' || c.name || ' (' || v_mobile || ') applied again for ' || v_post || ' at ' || b.name
                                         || '. Previous: ' || coalesce(c.rejection_reason, c.pipeline_status) || '.');
      return jsonb_build_object('status', 'updated', 'ref', v_ref, 'notify', null);
    end if;
    insert into notifications (sender, recipient, message)
    values ('HR Portal', c.assigned_hr, c.name || ' (' || v_mobile || ') applied again: ' || v_post || ' at ' || b.name || ' (' || v_ref || ').');
    return jsonb_build_object('status', 'updated', 'ref', v_ref, 'notify', c.assigned_hr);
  end if;

  v_age_review := case when v_age is null then null
                       when v_min is not null and v_age < v_min then 'under'
                       when v_max is not null and v_age > v_max then 'over' end;
  insert into candidates (source, name, mobile, marital_status, father_name, email, address, posts, applied_locations,
                          assigned_hr, received_at, form_data, application_folder, next_action, next_action_at,
                          consent_version, consented_at, source_channel, referred_by, age_review, age_at_apply)
  values ('online', v_name, v_mobile,
          nullif(left(trim(p ->> 'marital_status'), 40), ''), nullif(left(trim(p ->> 'father_name'), 120), ''),
          nullif(left(trim(p ->> 'email'), 120), ''), nullif(left(trim(p ->> 'address'), 500), ''),
          array[v_post], array[b.name], b.hr_username, now(), v_form, v_folder,
          case when v_age_review is null then 'Follow-up start immediately' else 'Age review: allow or reject' end, now(),
          v_consent, now(), v_src, v_ref_by, v_age_review, v_age)
  returning * into c;
  insert into applications (ref, candidate_id, post, branch_id, form_data, folder, consent_version, source_channel, referred_by)
  values (v_ref, c.id, v_post, b.id, v_form, v_folder, v_consent, v_src, v_ref_by);
  insert into notifications (sender, recipient, message)
  values ('HR Portal', b.hr_username, 'New online application: ' || v_name || ' (' || v_mobile || ') for ' || v_post || ' at ' || b.name || ' (' || v_ref || ').'
          || case v_age_review when 'under' then ' Age ' || v_age || ', under ' || v_min || ': waiting in Age review.'
                               when 'over' then ' Age ' || v_age || ', over ' || v_max || ': waiting in Age review.' else '' end);
  return jsonb_build_object('status', 'ok', 'ref', v_ref, 'notify', b.hr_username);
end $$;
revoke all on function submit_application(jsonb, text) from public;
grant execute on function submit_application(jsonb, text) to anon, authenticated;
