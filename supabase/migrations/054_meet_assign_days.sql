-- Add-only multi-day scanner grants. A single call is an atomic unit of work.
begin;
set local lock_timeout = '3s';

create function public.meet_assign_days(
  p_token text, p_event uuid, p_days uuid[], p_accounts uuid[], p_cat integer,
  p_sport text default '', p_faculty text default '', p_cross boolean default false
) returns jsonb
language plpgsql security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  d meet.days;
  person record;
  is_sports boolean;
  game text := nullif(trim(p_sport),'');
  faculty_scope text := nullif(trim(p_faculty),'');
  inserted integer := 0;
  kept integer := 0;
  suspended integer := 0;
  was_enabled boolean;
  result jsonb;
begin
  if event_pass_private.admin_id(p_token) is null then
    raise exception 'เฉพาะแอดมินเท่านั้นที่มอบหมายผู้สแกนได้';
  end if;
  if coalesce(cardinality(p_days),0) not between 1 and 90 or
     coalesce(cardinality(p_accounts),0)=0 or p_event is null then
    raise exception 'เลือกวันและบัญชีผู้สแกนก่อน';
  end if;

  -- Use the same per-event mutex as meet_api, including single-day edits and revocations.
  perform pg_advisory_xact_lock(hashtextextended(p_event::text,49));
  select e.sports into is_sports from meet.events e where e.id=p_event
    and not exists (select from meet.trash t where t.eid=e.id);
  if not found then raise exception 'ไม่พบกิจกรรม'; end if;
  if p_cat is null or p_cat not in (0,1,2) or (not is_sports and p_cat<>1)
     or (game is not null and (not is_sports or p_cat=1)) then
    raise exception 'ตรวจสอบกลุ่มผู้เข้าร่วมและประเภทกีฬา';
  end if;
  if faculty_scope is not null and (p_cross or not exists(
     select from public.academic_faculties f where f.name=faculty_scope)) then
    raise exception 'ตรวจสอบคณะที่อนุญาต';
  end if;

  -- Reject stale selections, duplicates and accounts that have changed roles.
  perform 1 from public.users u where u.id=any(p_accounts)
    and u.role in ('CLUB','STAFF') order by u.id for share;
  if (select count(*) from public.users u where u.id=any(p_accounts)
      and u.role in ('CLUB','STAFF')) <> cardinality(p_accounts) then
    raise exception 'เลือกเฉพาะบัญชีสตาฟสโมสรหรือสตาฟส่วนกลางที่ไม่ซ้ำกัน';
  end if;
  if (select count(*) from meet.days b where b.eid=p_event and b.id=any(p_days))
    <> cardinality(p_days) then raise exception 'ตรวจสอบวันที่เลือกให้ตรงกับกิจกรรม'; end if;

  for d in select * from meet.days b where b.eid=p_event and b.id=any(p_days) order by b.id for update loop
    if d.closed or d.ends<=clock_timestamp() then
      raise exception 'รอบวันที่ % ปิดแล้ว กรุณาเลือกวันใหม่',d.day;
    end if;
    if game is not null and (game=any(d.sports)) is not true then
      raise exception 'ไม่มีกีฬาที่เลือกในวันที่ %',d.day;
    end if;
    for person in select u.id,u.student_id,u.role,u.faculty from public.users u
      where u.id=any(p_accounts) order by u.id loop
      select a.enabled into was_enabled from meet.assignments a where a.did=d.id and a.actor=person.id;
      if found then
        if was_enabled then kept:=kept+1; else suspended:=suspended+1; end if;
        continue;
      end if;
      if person.role='CLUB' and not coalesce(p_cross,false) and faculty_scope is null
         and nullif(trim(person.faculty),'') is null then raise exception 'กรุณาระบุคณะให้สตาฟสโมสร'; end if;
      -- Keep single-day authorization, default faculty restrictions and the audit trail.
      result:=public.meet_api(p_token,'assign',jsonb_build_object(
        'event',p_event,'day',d.id,'sid',person.student_id,'cat',p_cat,
        'since',d.starts,'until',d.ends,'sport',game,'faculty',faculty_scope,
        'cross',case when p_cross then 'on' else '' end,'reason','มอบหมายตามวันและเวลาสแกนของกิจกรรม'
      ));
      if result->>'ok' is distinct from 'true' then raise exception 'มอบหมายไม่สำเร็จ'; end if;
      inserted:=inserted+1;
    end loop;
  end loop;
  if inserted+kept+suspended<>cardinality(p_days)*cardinality(p_accounts) then
    raise exception 'ข้อมูลเปลี่ยนแล้ว กรุณาลองใหม่';
  end if;
  return jsonb_build_object('added',inserted,'kept',kept,'suspended',suspended);
end $$;
revoke all on function public.meet_assign_days(text,uuid,uuid[],uuid[],integer,text,text,boolean) from public,anon,authenticated;
grant execute on function public.meet_assign_days(text,uuid,uuid[],uuid[],integer,text,text,boolean) to anon,authenticated;
notify pgrst,'reload schema';
commit;
