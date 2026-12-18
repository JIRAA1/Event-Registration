-- Reversible removal for multi-day events only. Keep the original event and all child rows.
begin;
set local lock_timeout='3s';

create table meet.trash(
 eid uuid primary key references meet.events(id),
 deleted_at timestamptz not null default clock_timestamp(),
 actor uuid not null
);
revoke all on meet.trash from public,anon,authenticated;

-- Extend the two entry points from 050, abort atomically on schema drift.
do $migration$
declare
 src text:=pg_get_functiondef('public.meet_api(text,text,jsonb)'::regprocedure);
 info text:=pg_get_functiondef('public.meet_registration_info(uuid,text)'::regprocedure);
 auth text:=$a$admin:=role_name='ADMIN';$a$;
 listing text:=$a$jsonb_build_object('time',z,'events',$a$;
 visible text:='from meet.events h where admin or h.published';
 public_filter text:='where h.id=p_event and';
begin
 if strpos(src,auth)=0 or strpos(src,listing)=0 or strpos(src,visible)=0 or
    strpos(info,public_filter)=0 or strpos(src,'meet.trash')<>0 then
   raise exception 'Unexpected meet API version, expected migration 050';
 end if;
 src:=replace(src,auth,auth||$body$
 if p_action in ('trash','restore') then
   if admin is not true then raise exception 'เฉพาะผู้ดูแลระบบเท่านั้น'; end if;
   perform pg_advisory_xact_lock(hashtextextended(ev::text,49));
   select * into e from meet.events where id=ev for update;
   if not found then raise exception 'ไม่พบกิจกรรม'; end if;
   if (p->>'title') is distinct from e.title then raise exception 'ชื่อกิจกรรมไม่ตรงกัน'; end if;
   -- Scanners take a day lock before testing the publication flag.
   perform id from meet.days where eid=ev order by id for update;
   if p_action='trash' then
     insert into meet.trash(eid,actor) values(ev,me) on conflict(eid) do nothing;
     if not found then raise exception 'กิจกรรมอยู่ในถังขยะแล้ว'; end if;
     update meet.tickets t set expires=clock_timestamp(),fix=null
       from meet.days b where t.did=b.id and b.eid=ev and t.expires>z and not t.used;
   else
     delete from meet.trash where eid=ev;
     if not found then raise exception 'ไม่พบกิจกรรมในถังขยะ'; end if;
   end if;
   update meet.events set published=false where id=ev;
   insert into meet.log(eid,actor,action,detail) values(ev,me,p_action,e.title);
   return '{"ok":true}'::jsonb;
 end if;
 -- Reject stale tabs before they can republish, edit or issue a new QR.
 if ev is not null and p_action not in ('list','scan','create') then
   if (p_action in ('qr','rate') and role_name='STUDENT') or p_action='history'
      or (p_action='report' and admin) then
     perform pg_advisory_xact_lock_shared(hashtextextended(ev::text,49));
   else
     perform pg_advisory_xact_lock(hashtextextended(ev::text,49));
   end if;
   if exists(select from meet.trash t where t.eid=ev) then
     raise exception 'กิจกรรมถูกย้ายไปถังขยะแล้ว';
   end if;
 end if;
$body$);
 src:=replace(src,listing,$body$jsonb_build_object('time',z,'trash',
   case when admin then coalesce((select jsonb_agg(jsonb_build_object(
     'id',h.id,'title',h.title,'deleted',t.deleted_at) order by t.deleted_at desc)
     from meet.trash t join meet.events h on h.id=t.eid),'[]'::jsonb)
   else '[]'::jsonb end,'events',$body$);
 execute replace(src,visible,'from meet.events h where (admin or h.published)
   and not exists(select from meet.trash t where t.eid=h.id)');
 execute replace(info,public_filter,'where h.id=p_event and not exists(
   select from meet.trash t where t.eid=h.id) and');
end $migration$;
notify pgrst,'reload schema';
commit;
