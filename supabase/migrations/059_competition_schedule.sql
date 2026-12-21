-- Separate fixtures from registration, attendance, scan grants and Passcodes.
begin;
set local lock_timeout='3s';
set local statement_timeout='20s';

create table meet.competitions (
 eid uuid primary key references meet.events(id) on delete cascade,
 published boolean not null default false,
 revision integer not null default 0,
 logos jsonb not null default '{}'
);
create table meet.fixtures (
 eid uuid references meet.competitions on delete cascade,
 id integer not null,
 data jsonb not null,
 removed boolean not null default false,
 primary key(eid,id)
);
create table meet.fixture_history (
 at timestamptz default now(), eid uuid not null, actor uuid not null,
 revision integer not null, operation text not null, affected int[] not null,
 primary key(eid,revision)
);
revoke all on meet.competitions,meet.fixtures,meet.fixture_history from public,anon,authenticated;

-- Each slot is either an academic faculty name or a link to an earlier match.
create function meet.slot_name(e uuid, slot text) returns text
language sql stable set search_path=pg_catalog,pg_temp as $$
 select case when left(slot,1)='@' then
   (select data->>'winner' from meet.fixtures where eid=e and id=substr(slot,2)::int and not removed)
 else slot end
$$;

create function meet.check_fixtures(e uuid) returns void
language plpgsql set search_path=pg_catalog,pg_temp as $$
declare f record; g jsonb; src meet.fixtures; slot text; a text; b text; side text;
begin
 -- Evaluate after the entire batch, so removing a whole bracket is one operation.
 for f in select * from meet.fixtures where eid=e and not removed loop
  g:=f.data;
  a:=meet.slot_name(e,g->>'a'); b:=meet.slot_name(e,g->>'b');
  if a=b or g->>'a'=g->>'b' then raise exception 'คู่ M% ต้องเลือกคนละทีม',f.id; end if;
  if (g->>'status' in ('live','done') or g?'points') and
     (a is null or b is null or g->'played' is distinct from jsonb_build_array(a,b)) then
    raise exception 'คู่ M% มีผลแล้ว ตรวจสอบหรือล้างผลคู่ถัดไปก่อน',f.id;
  end if;
  if g->>'status'='cancel' then continue;end if;
  if exists(select from meet.fixtures p where p.eid=e and p.id<>f.id and not p.removed
    and p.data->>'status'<>'cancel' and p.data->>'day'=g->>'day' and lower(p.data->>'venue')=lower(g->>'venue')
    and p.data->>'start'<g->>'end' and p.data->>'end'>g->>'start') then
    raise exception 'สนามและเวลาของคู่ M% ซ้ำกับคู่อื่น',f.id;
  end if;
  foreach side in array array['a','b'] loop
   slot:=g->>side;
   if left(slot,1)='@' then
    select * into src from meet.fixtures p where p.eid=e and p.id=substr(slot,2)::int;
    if not found or src.id=f.id or src.data->>'sport'<>g->>'sport' or src.data->>'status'='cancel'
       or (src.data->>'day',src.data->>'end')>(g->>'day',g->>'start')
       or src.data->>'round' in ('final','third') or g->>'round'='group' then
      raise exception 'ตรวจคู่ก่อนหน้า กีฬา และเวลาของคู่ M%',f.id;
    end if;
    if exists(select from meet.fixtures p where p.eid=e and p.id<>f.id and not p.removed
      and p.data->>'status'<>'cancel' and slot in(p.data->>'a',p.data->>'b')) then
     raise exception 'ผู้ชนะคู่ M% มีคู่ถัดไปแล้ว',src.id;
    end if;
   elsif g->>'round'='group' and exists(select from meet.fixtures p where p.eid=e and not p.removed
     and p.data->>'status'<>'cancel' and p.data->>'sport'=g->>'sport' and p.data->>'round'='group'
     and p.data->>'group'<>g->>'group' and slot in(p.data->>'a',p.data->>'b')) then
     raise exception 'คณะนี้อยู่ในสายอื่นของกีฬานี้แล้ว';
   end if;
   if (g->>('bye'||side))::boolean and (left(slot,1)='@' or g->>'round' in ('group','first')
      or left(g->>(case when side='a' then 'b' else 'a' end),1)<>'@'
      or exists(select from meet.fixtures p where p.eid=e and not p.removed and p.data->>'status'<>'cancel'
        and p.data->>'sport'=g->>'sport' and (p.data->>'day',p.data->>'start')<(g->>'day',g->>'start')
        and slot in(p.data->>'a',p.data->>'b'))) then
      raise exception 'ตรวจทีมที่ผ่านรอบแรกและคู่ที่รอผู้ชนะใน M%',f.id;
   end if;
  end loop;
 end loop;
end $$;

create function public.competition_schedule(p_token text,p_action text,p_event uuid default null,p_data jsonb default '{}')
returns jsonb language plpgsql security definer set search_path=pg_catalog,extensions,public,pg_temp as $$
declare
 actor_id uuid; r text; manager boolean; board meet.competitions; ev meet.events;
 ids integer[]:='{}'; k int; g jsonb; old jsonb; col text; v text;
 a text; b text; pair jsonb; x int; y int; sa int:=0; sb int:=0; n int:=0;
 target int; kind text; final boolean; partial boolean; win text; reason text;
begin
 select u.id,u.role into actor_id,r from public.users u join public.app_sessions s on s.user_id=u.id
  where s.token_hash=encode(digest(p_token,'sha256'),'hex') and s.expires_at>clock_timestamp();
 if actor_id is null or r not in ('ADMIN','STAFF','CLUB','STUDENT') then raise exception 'กรุณาเข้าสู่ระบบใหม่';end if;
 manager:=r in ('ADMIN','STAFF');
 if p_data is null or jsonb_typeof(p_data)<>'object' or octet_length(p_data::text)>180000 then raise exception 'ข้อมูลไม่ถูกต้องหรือใหญ่เกินไป';end if;
 if p_action='index' then
  return (select coalesce(jsonb_agg(jsonb_build_object('id',h.id,'title',h.title,'revision',coalesce(c.revision,0),
   'enabled',coalesce(c.published,false),'published',coalesce(c.published,false) and h.published,
   'eventPublished',h.published) order by h.published desc,h.created desc),'[]')
   from meet.events h left join meet.competitions c on h.id=c.eid
   where (manager or (h.published and c.published)) and not exists(select from meet.trash t where t.eid=h.id));
 end if;
 if p_action<>'read' then
  if not manager then raise exception 'เฉพาะสตาฟส่วนกลางและแอดมิน'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_event::text,49));
 end if;
 select * into ev from meet.events e where e.id=p_event and not exists(select from meet.trash t where t.eid=e.id);
 if not found then raise exception 'ไม่พบกิจกรรม';end if;
 select * into board from meet.competitions where eid=p_event;
 if not manager and not (ev.published and coalesce(board.published,false)) then raise exception 'ยังไม่เปิดตารางแข่ง';end if;
 if p_action='read' then
  return jsonb_build_object('revision',coalesce(board.revision,0),'enabled',coalesce(board.published,false),
   'logos',coalesce(board.logos,'{}'),'days',array(select day from meet.days where eid=p_event order by day),
   'faculties',array(select name from public.academic_faculties order by name),
   'games',coalesce((select jsonb_agg(data||jsonb_build_object('id',id,'removed',removed) order by id)
     from meet.fixtures where eid=p_event and (manager or not removed)),'[]'::jsonb));
 end if;
 if not manager or p_action is null then raise exception 'ไม่มีสิทธิ์';end if;
 if (p_data->>'revision')::int is distinct from coalesce(board.revision,0) then
   raise exception 'ตารางถูกแก้จากเครื่องอื่น โปรดโหลดข้อมูลล่าสุด';end if;
 insert into meet.competitions(eid) values(p_event) on conflict do nothing;
 if p_action='publish' then
  if jsonb_typeof(p_data->'enabled') is distinct from 'boolean' then raise exception 'ตรวจสถานะ';end if;
  if (p_data->>'enabled')::boolean and not ev.published then raise exception 'เผยแพร่กิจกรรมก่อนเปิดตาราง';end if;
  update meet.competitions set published=(p_data->>'enabled')::boolean where eid=p_event;
 elsif p_action='logo' then
  col:=p_data->>'faculty'; v:=nullif(p_data->>'logo','');
  if not exists(select from public.academic_faculties where name=col) or
    (v is not null and (length(v)>150000 or v!~'^data:image/png;base64,iVBORw0KGgo[A-Za-z0-9+/]+=*$')) then raise exception 'ตรวจคณะและไฟล์โลโก้';end if;
  update meet.competitions set logos=case when v is null then logos-col else logos||jsonb_build_object(col,v) end where eid=p_event;
 elsif p_action in ('trash','restore') then
  ids:=array(select value::int from jsonb_array_elements_text(p_data->'ids'));
  if cardinality(ids) not between 1 and 1000 or
    (select count(*) from meet.fixtures where eid=p_event and id=any(ids) and removed=(p_action='restore'))<>cardinality(ids)
    then raise exception 'รายการที่เลือกไม่ตรงกับข้อมูลล่าสุด';end if;
  update meet.fixtures set removed=p_action='trash' where eid=p_event and id=any(ids);
 elsif p_action in ('save','score') then
  k:=(p_data->>'id')::int;
  if k is not null then
   select data into old from meet.fixtures where eid=p_event and id=k and not removed;
   if not found then raise exception 'ไม่พบคู่แข่งขัน';end if;
  elsif p_action='score' then raise exception 'กรุณาเลือกคู่แข่งขัน';
  else select coalesce(max(id),0)+1 into k from meet.fixtures where eid=p_event;
  end if;
  ids:=array[k];
  if p_action='save' then
   g:='{}';
   foreach col in array array['day','sport','venue','start','end','round','a','b','format','status'] loop
    v:=trim(p_data->>col);
    if coalesce(length(v),0) not between 1 and 160 then raise exception 'กรอกข้อมูลคู่แข่งขันให้ครบ';end if;
    g:=g||jsonb_build_object(col,v);
   end loop;
   if not exists(select from meet.days d where d.eid=p_event and d.day::text=g->>'day')
      or g->>'start'!~'^([01][0-9]|2[0-3]):[0-5][0-9]$' or g->>'end'!~'^([01][0-9]|2[0-3]):[0-5][0-9]$'
      or g->>'start'>=g->>'end' or g->>'round' not in ('group','first','quarter','semi','final','third','other')
      or g->>'format' not in ('sets','half','quarter','round') or length(coalesce(p_data->>'note',''))>300 then
    raise exception 'ตรวจวัน เวลา รอบ และรูปแบบคะแนน';end if;
   if g->>'round'='group' and coalesce(trim(p_data->>'group'),'')!~'^[A-H]$' then raise exception 'กรุณาเลือกสาย';end if;
   foreach col in array array['a','b'] loop
    v:=g->>col;
    if v!~'^@[1-9][0-9]{0,8}$' and not exists(select from public.academic_faculties where name=v) then raise exception 'กรุณาเลือกคณะหรือคู่ก่อนหน้า';end if;
   end loop;
   g:=g||jsonb_build_object('byea',coalesce((p_data->>'byea')::boolean,false),'byeb',coalesce((p_data->>'byeb')::boolean,false),
     'note',coalesce(p_data->>'note',''),'group',case when g->>'round'='group' then trim(p_data->>'group') else '' end);
   if old?'points' then
    if (g-array['venue','note','day','start','end']) is distinct from (old-array['venue','note','day','start','end','played','points','winner','goal','reason','partial','total']) then
     raise exception 'ล้างผลก่อนเปลี่ยนทีม กีฬา รอบ หรือสถานะ';end if;
    g:=old||g;
   elsif g->>'status' not in ('planned','delay','cancel') then raise exception 'กรุณาบันทึกคะแนนเพื่อเริ่มแข่งขัน';end if;
  else
   g:=old-array['played','points','winner','goal','reason','partial','total'];
   if p_data->>'clear'='true' then g:=g||'{"status":"planned"}'::jsonb;
   else
    a:=meet.slot_name(p_event,g->>'a');b:=meet.slot_name(p_event,g->>'b');
    if a is null or b is null or g->>'status'='cancel' then raise exception 'ทีมยังไม่ครบหรือยกเลิกการแข่งขัน';end if;
    kind:=g->>'format';target:=coalesce((p_data->>'goal')::int,2);
    final:=coalesce((p_data->>'final')::boolean,false);
    partial:=kind='sets' and not final and coalesce((p_data->>'partial')::boolean,false);
    if target not in (2,3) or jsonb_typeof(p_data->'points') is distinct from 'array'
      or coalesce(jsonb_array_length(p_data->'points'),0) not between 1 and 12 then raise exception 'ตรวจจำนวนช่วงคะแนน';end if;
    for pair in select value from jsonb_array_elements(p_data->'points') loop
     if jsonb_typeof(pair)<>'array' or jsonb_array_length(pair)<>2 or jsonb_typeof(pair->0)<>'number' or jsonb_typeof(pair->1)<>'number'
       or pair->>0!~'^[0-9]{1,3}$' or pair->>1!~'^[0-9]{1,3}$' then raise exception 'ใส่คะแนนทั้งสองทีมตั้งแต่ 0 ถึง 999';end if;
     x:=(pair->>0)::int;y:=(pair->>1)::int;n:=n+1;
     if kind='sets' then
      if greatest(sa,sb)>=target then raise exception 'มีเซตเกินหลังได้ผู้ชนะ';end if;
      if partial and n=jsonb_array_length(p_data->'points') then continue;end if;
      if x=y then raise exception 'เซตที่จบแล้วต้องมีผู้ชนะ';end if;
      sa:=sa+(x>y)::int;sb:=sb+(y>x)::int;
     else sa:=sa+x;sb:=sb+y;end if;
    end loop;
    if final then
     if (kind='sets' and greatest(sa,sb)<>target) or (kind='half' and n<2) or (kind='quarter' and n<4) then raise exception 'ยังกรอกคะแนนไม่ครบ';end if;
     if sa=sb then
      if p_data->>'decide' in ('a','b') then
       win:=case p_data->>'decide' when 'a' then a else b end;reason:=trim(p_data->>'reason');
       if coalesce(length(reason),0) not between 1 and 140 then raise exception 'ระบุวิธีตัดสินเมื่อคะแนนเสมอ';end if;
      elsif g->>'round' not in ('group','other') or exists(select from meet.fixtures q where q.eid=p_event and not q.removed and '@'||k in(q.data->>'a',q.data->>'b')) then
       raise exception 'ระบุผู้ชนะและวิธีตัดสินเมื่อคะแนนเสมอ';end if;
     else win:=case when sa>sb then a else b end;end if;
    end if;
    g:=g||jsonb_build_object('points',p_data->'points','status',case when final then 'done' else 'live' end,
     'played',array[a,b],'winner',win,'goal',target,'reason',reason,'partial',partial,'total',array[sa,sb]);
   end if;
  end if;
  insert into meet.fixtures(eid,id,data) values(p_event,k,g) on conflict(eid,id) do update set data=excluded.data;
 else raise exception 'ไม่รองรับคำสั่งนี้'; end if;
 if p_action in ('save','score','trash','restore') then perform meet.check_fixtures(p_event);end if;
 update meet.competitions set revision=revision+1 where eid=p_event returning * into board;
 insert into meet.fixture_history(eid,actor,revision,operation,affected) values(p_event,actor_id,board.revision,p_action,ids);
 return jsonb_build_object('revision',board.revision,'id',k);
end $$;
revoke all on function meet.slot_name(uuid,text),meet.check_fixtures(uuid),public.competition_schedule(text,text,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.competition_schedule(text,text,uuid,jsonb) to anon,authenticated;
notify pgrst,'reload schema';
commit;
