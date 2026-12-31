-- Installation only adds an admin RPC. No automatic removal or retention timer.
begin;
set local lock_timeout='4s';
create function public.meet_empty_trash(p_token text, p_items jsonb, p_confirm text default null)
returns jsonb language plpgsql security definer
set search_path=pg_catalog,extensions,public,pg_temp set lock_timeout='4s' as $$
declare
  admin_id uuid; ids uuid[]; day_ids uuid[]; item jsonb; target uuid;
  reviewed jsonb; n int;
begin
  select u.id into admin_id from public.app_sessions s join public.users u on u.id=s.user_id
    where s.token_hash=encode(digest(p_token,'sha256'),'hex')
      and s.expires_at>clock_timestamp() and u.role='ADMIN';
  if admin_id is null then raise exception 'เฉพาะผู้ดูแลระบบเท่านั้น';end if;
  if jsonb_typeof(p_items) is distinct from 'array' or octet_length(p_items::text)>2000000 then
    raise exception 'กรุณาเลือกรายการในถังขยะ';
  end if;
  n:=jsonb_array_length(p_items);
  select array_agg(distinct (v->>'id')::uuid order by (v->>'id')::uuid) into ids
    from jsonb_array_elements(p_items) v where v->>'id' is not null;
  if n=0 or cardinality(ids) is distinct from n then raise exception 'รายการว่างหรือซ้ำ';end if;
  if p_confirm is not null then
    if p_confirm<>('ลบถาวร '||n) then raise exception 'ข้อความยืนยันไม่ตรงกัน';end if;
    -- Match the order and locks of restore, edit and scan. Never target a new item
    -- that arrived in the bin after the administrator reviewed the list.
    foreach target in array ids loop
      perform pg_advisory_xact_lock(hashtextextended(target::text,49));
    end loop;
    perform 1 from meet.events e join meet.trash t on t.eid=e.id
      where e.id=any(ids) order by e.id for update of e,t;
    perform 1 from meet.days where eid=any(ids) order by id for update;
  end if;

  select jsonb_agg(jsonb_build_object(
    'id',e.id,'title',e.title,'deleted',t.deleted_at,
    'days',(select count(*) from meet.days where eid=e.id),
    'entries',(select count(*) from meet.entries x join meet.days d on d.id=x.did where d.eid=e.id),
    'codes',(select count(*) from meet.codes c join meet.days d on d.id=c.did where d.eid=e.id),
    'issued',(select count(c.uid) from meet.codes c join meet.days d on d.id=c.did where d.eid=e.id),
    'fixtures',(select count(*) from meet.fixtures f where f.eid=e.id),
    'feedback',(select count(*) from meet.feedback where eid=e.id)
  ) order by t.deleted_at desc,e.id) into reviewed
  from jsonb_array_elements(p_items) v join meet.trash t on t.eid=(v->>'id')::uuid
    join meet.events e on e.id=t.eid
  where not e.published and e.title=v->>'title' and t.deleted_at=(v->>'deleted')::timestamptz;
  if jsonb_array_length(reviewed) is distinct from n then
    raise exception 'รายการในถังขยะเปลี่ยนไป กรุณาโหลดใหม่';
  end if;
  if p_confirm is null then return reviewed;end if;
  if reviewed is distinct from p_items then raise exception 'ข้อมูลเปลี่ยนไป กรุณาตรวจรายการใหม่';end if;

  select array_agg(id) into day_ids from meet.days where eid=any(ids);
  delete from meet.tickets where did=any(day_ids);
  delete from meet.codes where did=any(day_ids);
  delete from meet.entries where did=any(day_ids);
  delete from meet.assignments where did=any(day_ids);
  delete from meet.roster where did=any(day_ids);
  delete from meet.feedback where eid=any(ids);
  delete from meet.fixture_history where eid=any(ids);
  delete from meet.log where eid=any(ids);
  -- Daily quotas, registration pages and competitions/fixtures cascade via FKs.
  delete from meet.days where eid=any(ids);
  delete from meet.trash where eid=any(ids);
  delete from meet.events where id=any(ids) and not published;
  get diagnostics n = row_count;
  if n<>cardinality(ids) then raise exception 'ลบไม่ครบ ยกเลิกทุกรายการแล้ว';end if;
  for item in select value from jsonb_array_elements(reviewed) loop
    insert into meet.log(eid,actor,action,detail)
      values((item->>'id')::uuid,admin_id,'purge',(item-'title')::text);
  end loop;
  return jsonb_build_object('removed',n);
end $$;
revoke all on function public.meet_empty_trash(text,jsonb,text) from public;
grant execute on function public.meet_empty_trash(text,jsonb,text) to anon,authenticated;
notify pgrst,'reload schema';
commit;
