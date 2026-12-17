-- #1240: remove ONLY an unused feature. Never erase club-entered definitions or measurements.
-- For a used installation roll the web client back first, keep this additive schema and all data.
begin isolation level read committed;
do $$ begin
  if to_regclass('public.testing_definitions') is not null then
    -- Wait for an in-flight first INSERT before inspecting the fresh committed state.
    -- Keep this lock through DROP/COMMIT so a later first INSERT cannot slip past the guard.
    lock table public.testing_definitions in access exclusive mode;
    if exists(select from public.testing_definitions) then
      raise exception 'Testing data exists. Roll back the web release; keep definitions and measured history.' using errcode='55000';
    end if;
  end if;
end $$;
drop function if exists public.testing_history(uuid), public.testing_publish(uuid,integer), public.testing_save(uuid,integer,jsonb),
  public.testing_sheet(uuid), public.testing_open(uuid,uuid,date), public.testing_create_definition(uuid,text,text,text),
  public.testing_catalog(uuid), public.testing_groups();
drop function if exists public.testing_staff_row(uuid,uuid), public.testing_admin(uuid), public.testing_staff(uuid);
drop table if exists public.testing_rows, public.testing_sheets, public.testing_definitions;
commit;
