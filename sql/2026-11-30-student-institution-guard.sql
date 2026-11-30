-- Öğrenci kurum koruması (30.11.2026)
-- Sorun: Süper admin kayıt onayında kurum seçilmeyince öğrenci institution_id = NULL ile açılıyordu.
-- Kurumsuz öğrenci sınıf / ders seçme ekranlarında görünmüyordu (ör. 4B'de 8 öğrenci varken 7 görünmesi).
-- Bu tetikleyiciler kurumu boş kalan öğrenciyi otomatik tamamlar:
--   1) Öğrenci kaydı eklenir/güncellenirken: kullanıcı hesabının kurumu, yoksa atanan koçun kurumu.
--   2) Öğrenci bir sınıfa eklendiğinde: sınıfın kurumu (öğrenci kurumsuzsa).
-- Dolu kurum asla değiştirilmez.

create or replace function public.students_fill_missing_institution()
returns trigger
language plpgsql
as $$
declare
  v_inst text;
begin
  if new.institution_id is not null and btrim(new.institution_id) <> '' then
    return new;
  end if;

  if new.user_id is not null then
    select u.institution_id into v_inst
    from public.users u
    where u.id = new.user_id and u.institution_id is not null and btrim(u.institution_id) <> '';
  end if;

  if v_inst is null and new.coach_id is not null then
    select u.institution_id into v_inst
    from public.users u
    where u.id = new.coach_id and u.institution_id is not null and btrim(u.institution_id) <> '';
  end if;

  if v_inst is not null then
    new.institution_id := v_inst;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_students_fill_missing_institution on public.students;
create trigger trg_students_fill_missing_institution
before insert or update of institution_id, coach_id, user_id on public.students
for each row execute function public.students_fill_missing_institution();

create or replace function public.class_students_fill_student_institution()
returns trigger
language plpgsql
as $$
declare
  v_inst text;
begin
  select c.institution_id::text into v_inst from public.classes c where c.id = new.class_id;
  if v_inst is null then
    return new;
  end if;

  update public.students s
     set institution_id = v_inst, updated_at = now()
   where s.id = new.student_id
     and (s.institution_id is null or btrim(s.institution_id) = '');

  update public.users u
     set institution_id = v_inst, updated_at = now()
    from public.students s
   where s.id = new.student_id
     and u.id = s.user_id
     and u.role = 'student'
     and (u.institution_id is null or btrim(u.institution_id) = '');

  return new;
end;
$$;

drop trigger if exists trg_class_students_fill_student_institution on public.class_students;
create trigger trg_class_students_fill_student_institution
after insert on public.class_students
for each row execute function public.class_students_fill_student_institution();
