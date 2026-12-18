begin;
set local lock_timeout='2s';
create table meet.pages (
 eid uuid primary key references meet.events on delete cascade,
 description text not null check(length(description)<=2000),
 banner text not null check(length(banner)<=2048 and (banner='' or banner like 'https://%')),
 accepting boolean not null
);
revoke all on meet.pages from public,anon,authenticated;

create function public.meet_registration_info(p_event uuid,p_token text default null)
returns jsonb language sql stable security definer set search_path=meet,public,extensions,pg_temp as $$
 with viewer as (
 select u.role from public.users u join public.app_sessions s on s.user_id=u.id
 where s.token_hash=encode(digest(p_token,'sha256'),'hex') and s.expires_at>now()
 )
 select jsonb_build_object('time',now(),'role',(select role from viewer),
 'id',h.id,'title',h.title,'sports',h.sports,'max_days',h.max_days,'published',h.published,
 'accepting',coalesce(pg.accepting,true),'description',pg.description,'banner',pg.banner,
 'days',coalesce((select jsonb_agg(jsonb_build_object(
 'day',b.day,'venue',b.venue,'sports',b.sports,'opens',b.opens,'closes',b.closes,'edits',b.edits,
 'starts',b.starts,'ends',b.ends,'closed',b.closed,'cap',b.cap,'overflow',b.overflow,
 'waitlist',b.waitlist,'counts',array[c.viewers,c.players]) order by b.day)
 from meet.days b cross join lateral (
 select count(*) filter(where cat=1) viewers,count(*) filter(where cat=2) players
 from meet.entries where did=b.id and state in ('BOOKED','IN','DONE')
 ) c where b.eid=h.id),'[]'::jsonb))
 from meet.events h left join meet.pages pg on pg.eid=h.id
 where h.id=p_event and (h.published or (select role from viewer)='ADMIN')
$$;
revoke all on function public.meet_registration_info(uuid,text) from public;
grant execute on function public.meet_registration_info(uuid,text) to anon,authenticated;

-- Extend only the multi-day RPC. Abort on unexpected server versions.
do $migration$
declare src text:=pg_get_functiondef('public.meet_api(text,text,jsonb)'::regprocedure);
 anchor text:='perform pg_advisory_xact_lock(hashtextextended(ev::text,49));';
 fields text:=$f$to_jsonb(h)||jsonb_build_object('days'$f$;
begin
 if strpos(src,anchor)=0 or strpos(src,fields)=0 then raise exception 'Unexpected meet_api version'; end if;
 src:=replace(src,fields,$f$to_jsonb(h)||coalesce((select to_jsonb(pg)-'eid' from meet.pages pg where pg.eid=h.id),'{"accepting":true}'::jsonb)||jsonb_build_object('days'$f$);
 execute replace(src,anchor,anchor||$body$
 if p_action='page' and admin then
   insert into meet.pages(eid,description,banner,accepting)
   values(ev,trim(p->>'description'),trim(p->>'banner'),(p->>'accepting')::boolean)
   on conflict(eid) do update set description=excluded.description,banner=excluded.banner,accepting=excluded.accepting;
   insert into meet.log(eid,actor,action,detail) values(ev,me,'page',p->>'accepting');
   return '{"ok":true}';
 end if;
 if p_action='book' and not exists(
   select from meet.events h left join meet.pages pg on pg.eid=h.id
   where h.id=ev and h.published and coalesce(pg.accepting,true)
 ) then raise exception 'ปิดรับสมัครออนไลน์แล้ว'; end if;
$body$);
end $migration$;
notify pgrst,'reload schema';
commit;
