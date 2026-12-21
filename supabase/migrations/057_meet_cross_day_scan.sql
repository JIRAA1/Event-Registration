-- Permit an explicit Bangkok date on either side of the scheduled day.
-- Keep the same assigned roles, time gates, audit trail and integer minute offsets.
begin;
set local lock_timeout='4s';
do $patch$
declare
 src text:=pg_get_functiondef('public.meet_api(text,text,jsonb)'::regprocedure);
 before_block text;
 after_block text;
 first_pos int;
 last_pos int;
begin
 first_pos:=strpos(src,'or k is null or k not between 0 and 1439');
 last_pos:=strpos(src,'update meet.days set scan_extra=case when k=0');
 if first_pos=0 or last_pos<=first_pos then raise exception 'Unexpected scan_hours definition'; end if;
 before_block:=substr(src,first_pos,last_pos-first_pos);
 if strpos(before_block,'transferred')=0 or strpos(before_block,'previous')=0 or
   strpos(before_block,'ภายในวันกิจกรรมเท่านั้น')=0 then raise exception 'Unexpected scan_hours guards';end if;
 after_block:=$new$or k is null or k<0 then raise exception 'ตรวจสอบกลุ่มและเวลา'; end if;
   if (p->>'previous')::integer is distinct from coalesce((d.scan_extra->>st)::integer,0) then
     raise exception 'มีการแก้ไขเวลาจากเครื่องอื่น กรุณารีเฟรช';
   end if;
   if k>0 then
     if d.closed or d.scan_extra ? 'transferred' then
       raise exception 'ปิดรอบหรือโอนรหัสแล้ว ไม่สามารถเปิดสแกนเพิ่มได้';
     end if;
     declare
       edge timestamptz:=case when p->>'side'='early' then d.starts-make_interval(mins=>k)
                              else d.ends+make_interval(mins=>k) end;
     begin
       -- Existing same-day clients need no new parameter. Cross-day switches must
       -- confirm the exact instant, including after an admin edits the base schedule.
       if (p ? 'edge' or (edge at time zone 'Asia/Bangkok')::date<>d.day)
          and (p->>'edge')::timestamptz is distinct from edge then
         raise exception 'เวลาไม่ตรงกับรอบกิจกรรม กรุณาเลือกวันและเวลาอีกครั้ง';
       end if;
       if p->>'side'='late' and edge<=clock_timestamp() then
         raise exception 'กรุณาเลือกเวลาสิ้นสุดที่ยังไม่ผ่านไป';
       end if;
     end;
   end if;
   $new$;
 execute replace(src,before_block,after_block);
end $patch$;
notify pgrst,'reload schema';
commit;
