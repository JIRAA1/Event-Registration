-- Revoke exactly the (day, account) pairs shown in the admin's preview.
begin;
set local lock_timeout = '3s';

create function public.meet_revoke_club_days(p_token text,p_event uuid,p_grants jsonb)
returns jsonb language plpgsql security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  item record;
  expected integer;
  revoked integer := 0;
  result jsonb;
begin
  if event_pass_private.admin_id(p_token) is null then
    raise exception 'เฉพาะแอดมินเท่านั้นที่ถอนสิทธิ์ผู้สแกนได้';
  end if;
  if p_event is null or jsonb_typeof(p_grants) is distinct from 'array' then
    raise exception 'กรุณาเลือกกิจกรรมและสิทธิ์ที่จะถอน';
  end if;
  expected:=jsonb_array_length(p_grants);
  if expected=0 then raise exception 'ไม่มีสิทธิ์ให้ถอน'; end if;

  perform pg_advisory_xact_lock(hashtextextended(p_event::text,49));
  if not exists (select from meet.events e where e.id=p_event
    and not exists (select from meet.trash t where t.eid=e.id)) then
    raise exception 'ไม่พบกิจกรรม';
  end if;

  for item in
    select a.did, u.student_id
    from (select distinct did,actor from jsonb_to_recordset(p_grants) as g(did uuid,actor uuid)) x
    join meet.days d on d.id=x.did and d.eid=p_event
    join meet.assignments a on a.did=x.did and a.actor=x.actor and a.enabled
    join public.users u on u.id=a.actor and u.role='CLUB'
    order by a.actor,a.did
    for share of u for update of a
  loop
    -- Use the existing single-day audit and disable path; keep attendance and scan history.
    result:=public.meet_api(p_token,'assign',jsonb_build_object(
      'event',p_event,'day',item.did,'sid',item.student_id,'enabled',false,
      'reason','ถอนสิทธิ์สตาฟสโมสรตามรายการที่แอดมินยืนยัน'
    ));
    if result->>'ok' is distinct from 'true' then raise exception 'ถอนสิทธิ์ไม่สำเร็จ'; end if;
    revoked:=revoked+1;
  end loop;
  if revoked<>expected then
    raise exception 'รายการสิทธิ์เปลี่ยนไป กรุณาตรวจสอบรายชื่ออีกครั้ง';
  end if;
  return jsonb_build_object('revoked',revoked);
end $$;

revoke all on function public.meet_revoke_club_days(text,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.meet_revoke_club_days(text,uuid,jsonb) to anon,authenticated;
notify pgrst,'reload schema';
commit;
