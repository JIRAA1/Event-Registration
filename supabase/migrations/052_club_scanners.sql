-- Dedicated club logins are separate from both students and general staff.
begin;
set local lock_timeout = '3s';
set local statement_timeout = '25s';

-- Use the same catalog and exact names as registration_info and load_workspace.
create function event_pass_private.club_profile_ok(fac text, program text)
returns boolean language sql stable set search_path = public, pg_temp as $$
  select exists (
    select from public.academic_faculties f where f.name = trim(fac)
    and (nullif(trim(program),'') is null or exists (
      select from public.academic_majors m where m.faculty_id=f.id and m.name=trim(program)
    ))
  )
$$;
revoke all on function event_pass_private.club_profile_ok(text,text) from public, anon, authenticated;

-- Preserve the security, audit and original workflow of the installed 051 functions.
-- Each replacement must match exactly once or the transaction rolls back.
do $migration$
declare patch record; src text;
begin
  for patch in select * from (values
  ('public.admin_create_user(text,varchar,varchar,varchar,varchar,varchar,varchar)',
    $old$if p_role not in ('STAFF','ADMIN') then$old$,
    $new$if p_role='CLUB' and trim(p_username) ~ '[[:space:],;]' then
    return jsonb_build_object('success',false,'message','ชื่อบัญชีสโมสรต้องไม่มีช่องว่าง จุลภาค หรืออัฒภาค');
  end if;
  if p_role='CLUB' and not event_pass_private.club_profile_ok(p_faculty,p_major) then
    return jsonb_build_object('success',false,'message','กรุณาเลือกคณะและสาขาจากรายการเดียวกัน');
  end if;
  if p_role is null or p_role not in ('STAFF','ADMIN','CLUB') then$new$),
  ('public.admin_create_user(text,varchar,varchar,varchar,varchar,varchar,varchar)',
    'เลือกได้เฉพาะ STAFF หรือ ADMIN','ประเภทบัญชีเจ้าหน้าที่ไม่ถูกต้อง'),
  ('public.admin_update_user(text,uuid,varchar,varchar,varchar,varchar,varchar,integer,varchar,varchar,varchar)',
    $old$v_role not in ('STUDENT', 'STAFF')$old$,
    $new$v_role not in ('STUDENT', 'STAFF', 'CLUB')$new$),
  ('public.admin_update_user(text,uuid,varchar,varchar,varchar,varchar,varchar,integer,varchar,varchar,varchar)',
    $old$  update public.users$old$,
    $new$  if v_role='CLUB' and v_student_id ~ '[[:space:],;]' then
    return jsonb_build_object('success',false,'message','ชื่อบัญชีสโมสรต้องไม่มีช่องว่าง จุลภาค หรืออัฒภาค');
  end if;
  if v_role='CLUB' and not event_pass_private.club_profile_ok(p_faculty,p_major) then
    return jsonb_build_object('success',false,'message','กรุณาเลือกคณะและสาขาจากรายการเดียวกัน');
  end if;
  update public.users$new$),
  ('public.admin_delete_user(text,uuid)',
    $old$v_role not in ('STUDENT', 'STAFF')$old$,
    $new$v_role not in ('STUDENT', 'STAFF', 'CLUB')$new$),
  ('public.admin_delete_user(text,uuid)',
    $old$  delete from public.users where id = p_user_id;$old$,
    $new$  if v_role='CLUB' and exists(select from meet.assignments where actor=p_user_id) then
    return jsonb_build_object('success',false,'message','มีประวัติมอบหมาย กรุณาระงับสิทธิ์ในเมนูผู้สแกนแทนการลบบัญชี');
  end if;
  delete from public.users where id = p_user_id;$new$),
  ('public.admin_system_presence(text)',
    $old$count(*) filter(where role='STAFF')$old$,
    $new$count(*) filter(where role in ('STAFF','CLUB'))$new$),
  ('public.meet_api(text,text,jsonb)',
    $old$admin:=role_name='ADMIN';$old$,
    $new$admin:=role_name='ADMIN';
 if role_name='CLUB' then
   if p_action is null or p_action not in ('list','scan','history') then
     raise exception 'บัญชีสโมสรใช้ได้เฉพาะเครื่องสแกน';
   end if;
   if p_action='history' and not exists (
     select from meet.days b join meet.assignments a on a.did=b.id
     where b.eid=ev and b.id=(p->>'day')::uuid and a.actor=me and a.enabled
   ) then raise exception 'ไม่มีสิทธิ์ดูประวัติจุดสแกนนี้';end if;
 end if;$new$),
  ('public.meet_api(text,text,jsonb)',
    $old$counts where b.eid=h.id$old$,
    $new$counts where b.eid=h.id
   and (role_name<>'CLUB' or exists(select from meet.assignments a where a.did=b.id and a.actor=me and a.enabled))$new$),
  ('public.meet_api(text,text,jsonb)',
    $old$from meet.events h where (admin or h.published)$old$,
    $new$from meet.events h where (admin or h.published)
   and (role_name<>'CLUB' or exists(select from meet.assignments a join meet.days b on b.id=a.did
     where b.eid=h.id and a.actor=me and a.enabled))$new$),
  ('public.meet_api(text,text,jsonb)',
    $old$role in ('STAFF','STUDENT')$old$,
    $new$role in ('STAFF','STUDENT','CLUB')$new$),
  ('public.meet_api(text,text,jsonb)',
    $old$who.role='STUDENT' and coalesce(p->>'cross','')$old$,
    $new$who.role in ('STUDENT','CLUB') and coalesce(p->>'cross','')$new$),
  ('meet.scan(uuid,text,jsonb)',
    $old$if role_name='STUDENT' then problem:=gps$old$,
    $new$if role_name in ('STUDENT','CLUB') then problem:=gps$new$)
  ) as patches(fn,needle,replacement)
  loop
    src:=pg_get_functiondef(patch.fn::regprocedure);
    if array_length(string_to_array(src,patch.needle),1) is distinct from 2 then
      raise exception 'Unexpected definition for % at %',patch.fn,patch.needle;
    end if;
    execute replace(src,patch.needle,patch.replacement);
  end loop;
end $migration$;

alter table public.users add constraint users_role_with_club_check
  check (role in ('STUDENT','STAFF','ADMIN','CLUB')) not valid;
alter table public.users validate constraint users_role_with_club_check;
alter table public.users drop constraint users_role_check;
alter table public.users rename constraint users_role_with_club_check to users_role_check;
notify pgrst,'reload schema';
commit;
