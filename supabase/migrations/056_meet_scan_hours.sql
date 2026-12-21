-- Daily scan extensions. The scheduled hours, grants and registration cutoffs stay unchanged.
begin;
set local lock_timeout='4s';
alter table meet.days add column scan_extra jsonb not null default '{}'::jsonb;

create function meet.scan_edge(d meet.days, kind text, side text)
returns timestamptz language sql stable set search_path=pg_catalog as $$
 with span as (select greatest(0,
   case when kind in ('CLUB','ALL') then (d.scan_extra->>('CLUB_'||side))::int end,
   case when kind in ('STAFF','ALL') then (d.scan_extra->>('STAFF_'||side))::int end) as minutes)
 select case when side='early' then d.starts-make_interval(mins=>minutes)
             else d.ends+make_interval(mins=>minutes) end from span
$$;
create function meet.on_shift(d meet.days,a meet.assignments,kind text,z timestamptz)
returns boolean language sql stable set search_path=pg_catalog as $$
 select coalesce(a.enabled and z>=case when a.since<=d.starts then least(a.since,meet.scan_edge(d,kind,'early')) else a.since end
   and z<case when a.until_at>=d.ends then greatest(a.until_at,meet.scan_edge(d,kind,'late')) else a.until_at end,false)
$$;
revoke all on function meet.scan_edge(meet.days,text,text),meet.on_shift(meet.days,meet.assignments,text,timestamptz) from public,anon,authenticated;

-- Patch just the time gates of the installed routines. Stop if any required guard changed.
do $patch$
declare item record; src text; fn regprocedure;
begin
 for item in select * from (values
 ('public.meet_api(text,text,jsonb)',
 $old$elsif p_action='assign' and admin then$old$,
 $new$elsif p_action='scan_hours' and admin then
   select * into strict d from meet.days where eid=ev and id=(p->>'day')::uuid for update;
   k:=(p->>'minutes')::integer;
   st:=(p->>'role')||'_'||(p->>'side');
   if coalesce(p->>'role','') not in ('CLUB','STAFF') or coalesce(p->>'side','') not in ('early','late')
      or k is null or k not between 0 and 1439 then raise exception 'ตรวจสอบกลุ่มและเวลา'; end if;
   if (p->>'previous')::integer is distinct from coalesce((d.scan_extra->>st)::integer,0) then
     raise exception 'มีการแก้ไขเวลาจากเครื่องอื่น กรุณารีเฟรช';
   end if;
   if k>0 and (d.closed or d.scan_extra ? 'transferred' or
       (d.day+1)::timestamp at time zone 'Asia/Bangkok'<=clock_timestamp()) then
     raise exception 'รอบนี้ปิดแล้วหรือมีการโอนรหัสแล้ว'; end if;
   if k>0 and ((p->>'side'='early' and d.starts-make_interval(mins=>k)<d.day::timestamp at time zone 'Asia/Bangkok')
     or (p->>'side'='late' and d.ends+make_interval(mins=>k)>(d.day+1)::timestamp at time zone 'Asia/Bangkok')) then
     raise exception 'ขยายเวลาสแกนได้ภายในวันกิจกรรมเท่านั้น'; end if;
   update meet.days set scan_extra=case when k=0 then scan_extra-st else scan_extra||jsonb_build_object(st,k) end,
     updated=clock_timestamp() where id=d.id;
   why:=concat_ws(' · ',st,k||' นาที');
 elsif p_action='assign' and admin then$new$),
 ('public.meet_api(text,text,jsonb)',
 $old$'counts',array[counts.viewers,counts.players],$old$,
 $new$'counts',array[counts.viewers,counts.players],
 'scan_start',meet.scan_edge(b,case when role_name in ('ADMIN','STUDENT') then 'ALL' else role_name end,'early'),
 'scan_end',meet.scan_edge(b,case when role_name in ('ADMIN','STUDENT') then 'ALL' else role_name end,'late'),$new$),
 ('public.meet_api(text,text,jsonb)',
 $old$if d.closed or z<d.starts or z>=d.ends or r.state is null$old$,
 $new$if d.closed or z<meet.scan_edge(d,'ALL','early') or z>=meet.scan_edge(d,'ALL','late') or r.state is null$new$),
 ('public.meet_api(text,text,jsonb)',
 $old$if not d.closed and z<d.ends then raise exception 'ต้องปิดรอบก่อน';end if;$old$,
 $new$if not d.closed and z<meet.scan_edge(d,'ALL','late') then raise exception 'ต้องปิดรอบก่อน';end if;
 update meet.days set scan_extra=scan_extra||'{"transferred":true}'::jsonb where id=d.id;$new$),
 ('public.meet_api(text,text,jsonb)',
 $old$starts=excluded.starts,ends=excluded.ends,closed=excluded.closed,$old$,
 $new$scan_extra=case when excluded.closed or (meet.days.starts,meet.days.ends) is distinct from (excluded.starts,excluded.ends)
    then meet.days.scan_extra-array['CLUB_early','CLUB_late','STAFF_early','STAFF_late'] else meet.days.scan_extra end,
 starts=excluded.starts,ends=excluded.ends,closed=excluded.closed,$new$),
 ('meet.scan(uuid,text,jsonb)',
 $old$(a.enabled is not true or z<a.since or z>=a.until_at)$old$,
 $new$not meet.on_shift(d,a,role_name,z)$new$),
 ('meet.scan(uuid,text,jsonb)',
 $old$if d.closed or z<d.starts or z>=d.ends or not (select published$old$,
 $new$if d.closed or z<meet.scan_edge(d,role_name,'early') or z>=meet.scan_edge(d,role_name,'late') or not (select published$new$),
 ('meet.scan(uuid,text,jsonb)',
 $old$and not y.closed and y.ends>z$old$,
 $new$and not y.closed and meet.scan_edge(y,'ALL','late')>z$new$),
 ('public.field_board(text,uuid,uuid)',
 $old$and now()>=a.since and now()<a.until_at$old$,
 $new$and meet.on_shift(d,a,(select u.role::text from public.users u where u.id=who),now())$new$),
 ('public.meet_assign_days(text,uuid,uuid[],uuid[],integer,text,text,boolean)',
 $old$if d.closed or d.ends<=clock_timestamp()$old$,
 $new$if d.closed or meet.scan_edge(d,'ALL','late')<=clock_timestamp()$new$)
 ) v(name,old_text,new_text) loop
   fn:=item.name::regprocedure;
   src:=pg_get_functiondef(fn);
   if length(src)-length(replace(src,item.old_text,''))<>length(item.old_text) then
      raise exception 'Missing or repeated patch target in %: %',fn,item.old_text;
   end if;
   execute replace(src,item.old_text,item.new_text);
 end loop;
end $patch$;
notify pgrst,'reload schema';
commit;
