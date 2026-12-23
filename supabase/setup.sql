-- Wocheneinkauf: Datenbank. Mehrfaches Ausführen ist unschädlich.
--
-- Der öffentliche Schlüssel der App (Rolle "anon") hat keinen Zugriff auf die Tabellen.
-- Die App ruft nur die Funktionen ek_* auf, und jede prüft zuerst den Familien-Code.

create table if not exists public.ek_familien (
  id          uuid primary key default gen_random_uuid(),
  code        text not null unique,             -- 12 Zeichen, ohne Bindestriche
  name        text not null,
  erstellt_am timestamptz not null default now()
);

create table if not exists public.ek_mitglieder (
  familie_id  uuid not null references public.ek_familien on delete cascade,
  name        text not null,
  erstellt_am timestamptz not null default now(),
  primary key (familie_id, name)
);

-- Was jede Woche gebraucht wird
create table if not exists public.ek_standard (
  id          uuid primary key default gen_random_uuid(),
  familie_id  uuid not null references public.ek_familien on delete cascade,
  name        text not null,
  menge       text not null default '',
  kategorie   text not null default 'sonstiges',
  ab_woche    date not null,
  von         text not null,
  erstellt_am timestamptz not null default now()
);
create index if not exists ek_standard_familie on public.ek_standard (familie_id);

-- Merkt sich, welche Standard-Artikel schon in welche Woche übernommen wurden.
-- So taucht ein in dieser Woche gelöschter Artikel nicht sofort wieder auf.
create table if not exists public.ek_standard_woche (
  standard_id uuid not null references public.ek_standard on delete cascade,
  woche       date not null,
  primary key (standard_id, woche)
);

create table if not exists public.ek_artikel (
  id          uuid primary key,
  familie_id  uuid not null references public.ek_familien on delete cascade,
  woche       date not null check (extract(isodow from woche) = 1),   -- immer ein Montag
  name        text not null,
  menge       text not null default '',
  kategorie   text not null default 'sonstiges',
  wer         text not null default '',         -- wer es besorgt (leer = egal)
  standard_id uuid references public.ek_standard on delete set null,
  von         text not null,
  erstellt_am timestamptz not null default now(),
  erledigt_von text,
  erledigt_am  timestamptz                       -- leer = noch zu besorgen
);
create index if not exists ek_artikel_woche on public.ek_artikel (familie_id, woche);
create index if not exists ek_artikel_standard on public.ek_artikel (standard_id);

alter table public.ek_familien       enable row level security;
alter table public.ek_mitglieder     enable row level security;
alter table public.ek_standard       enable row level security;
alter table public.ek_standard_woche enable row level security;
alter table public.ek_artikel        enable row level security;
revoke all on public.ek_familien, public.ek_mitglieder, public.ek_standard,
  public.ek_standard_woche, public.ek_artikel from anon, authenticated;

-- ---------- intern ----------

create or replace function public.ek_familie(p_code text)
returns uuid language sql stable security definer set search_path = '' as $$
  select id from public.ek_familien
  where code = upper(regexp_replace(p_code, '[^0-9A-Za-z]', '', 'g'));
$$;

create or replace function public.ek_diese_woche()
returns date language sql stable set search_path = '' as $$
  select date_trunc('week', now() at time zone 'Europe/Berlin')::date;
$$;

-- ---------- von der App aufgerufen ----------

-- Neue Familie. Höchstens 20 pro Tag, damit niemand die Datenbank vollschreibt.
create or replace function public.ek_gruenden(p_familie text, p_name text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_code text;
        v_fam text := left(btrim(p_familie), 40); v_name text := left(btrim(p_name), 20);
begin
  if coalesce(v_fam, '') = '' or coalesce(v_name, '') = '' then return null; end if;
  if (select count(*) from public.ek_familien where erstellt_am > now() - interval '1 day') >= 20 then
    return null;
  end if;
  v_code := upper(left(replace(gen_random_uuid()::text, '-', ''), 12));
  insert into public.ek_familien (code, name) values (v_code, v_fam) returning id into v_id;
  insert into public.ek_mitglieder (familie_id, name) values (v_id, v_name);
  return jsonb_build_object('code', v_code, 'familie', v_fam, 'ich', v_name);
end $$;

-- Familie zum Code nachschlagen (für die Einladung): Name und bisherige Mitglieder
create or replace function public.ek_einladung(p_code text)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('code', f.code, 'familie', f.name, 'mitglieder',
    coalesce((select jsonb_agg(m.name order by m.erstellt_am) from public.ek_mitglieder m
              where m.familie_id = f.id), '[]'::jsonb))
  from public.ek_familien f where f.id = public.ek_familie(p_code);
$$;

-- Beitreten, oder auf einem weiteren Gerät mit demselben Namen anmelden
create or replace function public.ek_beitreten(p_code text, p_name text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_id uuid := public.ek_familie(p_code); v_name text := left(btrim(p_name), 20); v_alt text;
begin
  if v_id is null or coalesce(v_name, '') = '' then return null; end if;
  select name into v_alt from public.ek_mitglieder
    where familie_id = v_id and lower(name) = lower(v_name) limit 1;
  if v_alt is null then
    if (select count(*) from public.ek_mitglieder where familie_id = v_id) >= 20 then return null; end if;
    insert into public.ek_mitglieder (familie_id, name) values (v_id, v_name) on conflict do nothing;
  end if;
  return (select jsonb_build_object('code', code, 'familie', name, 'ich', coalesce(v_alt, v_name))
          from public.ek_familien where id = v_id);
end $$;

-- Alles für eine Woche. Legt beim ersten Öffnen einer Woche die Standard-Artikel an.
-- Offenes aus früheren Wochen erscheint in der aktuellen Woche weiter; Standard-Artikel
-- nicht, weil sie ohnehin jede Woche neu kommen.
create or replace function public.ek_stand(p_code text, p_woche date)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_fam uuid := public.ek_familie(p_code);
        v_akt date := public.ek_diese_woche();
        v_wo  date := date_trunc('week', p_woche)::date;
begin
  if v_fam is null then return null; end if;

  if v_wo between v_akt and v_akt + 56 then
    with neu as (
      insert into public.ek_standard_woche (standard_id, woche)
      select id, v_wo from public.ek_standard where familie_id = v_fam and ab_woche <= v_wo
      on conflict do nothing returning standard_id
    )
    insert into public.ek_artikel (id, familie_id, woche, name, menge, kategorie, standard_id, von)
    select gen_random_uuid(), v_fam, v_wo, s.name, s.menge, s.kategorie, s.id, s.von
    from neu join public.ek_standard s on s.id = neu.standard_id;
  end if;

  return jsonb_build_object(
    'familie', (select name from public.ek_familien where id = v_fam),
    'mitglieder', (select coalesce(jsonb_agg(name order by erstellt_am), '[]'::jsonb)
                   from public.ek_mitglieder where familie_id = v_fam),
    'artikel', (select coalesce(jsonb_agg(jsonb_build_object(
                  'id', id, 'woche', woche, 'name', name, 'menge', menge, 'kategorie', kategorie,
                  'wer', wer, 'jede', standard_id is not null, 'von', von,
                  'erledigt_von', erledigt_von, 'erledigt_am', erledigt_am) order by erstellt_am, name), '[]'::jsonb)
                from public.ek_artikel
                where familie_id = v_fam and (woche = v_wo or
                  (v_wo = v_akt and woche < v_akt and erledigt_am is null and standard_id is null))),
    'standard', (select coalesce(jsonb_agg(jsonb_build_object(
                  'id', id, 'name', name, 'menge', menge, 'kategorie', kategorie) order by lower(name)), '[]'::jsonb)
                 from public.ek_standard where familie_id = v_fam),
    'oft', (select coalesce(jsonb_agg(jsonb_build_object('name', name, 'menge', menge, 'kategorie', kategorie)
                    order by n desc, lower(name)), '[]'::jsonb)
            from (select (array_agg(name order by erstellt_am desc))[1] as name,
                         (array_agg(menge order by erstellt_am desc))[1] as menge,
                         (array_agg(kategorie order by erstellt_am desc))[1] as kategorie,
                         count(*) as n
                  from public.ek_artikel
                  where familie_id = v_fam and erstellt_am > now() - interval '120 days'
                  group by lower(name) order by count(*) desc limit 40) o)
  );
end $$;

-- Artikel anlegen oder ändern. Die ID vergibt das Handy, damit ein nach Funkloch
-- wiederholter Aufruf nichts doppelt anlegt.
create or replace function public.ek_speichern(
  p_code text, p_ich text, p_id uuid, p_woche date, p_name text, p_menge text,
  p_kategorie text, p_wer text, p_jede boolean)
returns boolean language plpgsql security definer set search_path = '' as $$
declare v_fam uuid := public.ek_familie(p_code);
        v_wo date := date_trunc('week', p_woche)::date;
        v_name text := left(btrim(p_name), 80);
        v_menge text := left(btrim(coalesce(p_menge, '')), 30);
        v_kat text := left(coalesce(p_kategorie, 'sonstiges'), 20);
        v_wer text := left(coalesce(p_wer, ''), 20);
        v_ich text := left(coalesce(p_ich, '?'), 20);
        v_alt public.ek_artikel; v_std uuid;
begin
  if v_fam is null then return null; end if;
  if coalesce(v_name, '') = '' or v_wo is null
     or v_wo not between public.ek_diese_woche() - 366 and public.ek_diese_woche() + 366 then
    return false;
  end if;

  select * into v_alt from public.ek_artikel where id = p_id for update;
  if v_alt.id is not null and v_alt.familie_id <> v_fam then return false; end if;
  v_std := v_alt.standard_id;
  if v_alt.id is not null then v_wo := greatest(v_wo, v_alt.woche); end if;

  if p_jede then
    if v_std is null then
      select id into v_std from public.ek_standard
        where familie_id = v_fam and lower(name) = lower(v_name) limit 1;
    end if;
    if v_std is null then
      insert into public.ek_standard (familie_id, name, menge, kategorie, ab_woche, von)
      values (v_fam, v_name, v_menge, v_kat, v_wo, v_ich) returning id into v_std;
    else
      update public.ek_standard set name = v_name, menge = v_menge, kategorie = v_kat where id = v_std;
      update public.ek_artikel set name = v_name, menge = v_menge, kategorie = v_kat
        where standard_id = v_std and woche > v_wo and erledigt_am is null;
    end if;
    insert into public.ek_standard_woche (standard_id, woche) values (v_std, v_wo) on conflict do nothing;
  elsif v_std is not null then
    delete from public.ek_artikel where standard_id = v_std and woche > v_wo and erledigt_am is null;
    delete from public.ek_standard where id = v_std;
    v_std := null;
  end if;

  insert into public.ek_artikel (id, familie_id, woche, name, menge, kategorie, wer, standard_id, von)
  values (p_id, v_fam, v_wo, v_name, v_menge, v_kat, v_wer, v_std, v_ich)
  on conflict (id) do update set name = excluded.name, menge = excluded.menge,
    kategorie = excluded.kategorie, wer = excluded.wer, standard_id = excluded.standard_id,
    woche = case when p_jede then excluded.woche else ek_artikel.woche end;
  return true;
end $$;

-- Abhaken oder zurücknehmen. Abgehaktes gehört danach zur Woche, in der es besorgt wurde.
create or replace function public.ek_abhaken(p_code text, p_ich text, p_id uuid, p_woche date, p_erledigt boolean)
returns boolean language plpgsql security definer set search_path = '' as $$
declare v_fam uuid := public.ek_familie(p_code);
begin
  if v_fam is null then return null; end if;
  update public.ek_artikel set
    erledigt_von = case when p_erledigt then left(coalesce(p_ich, '?'), 20) end,
    erledigt_am  = case when p_erledigt then now() end,
    woche        = case when p_erledigt then greatest(woche, date_trunc('week', p_woche)::date) else woche end
  where id = p_id and familie_id = v_fam and (erledigt_am is not null) <> p_erledigt;
  return true;
end $$;

create or replace function public.ek_loeschen(p_code text, p_id uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare v_fam uuid := public.ek_familie(p_code);
begin
  if v_fam is null then return null; end if;
  delete from public.ek_artikel where id = p_id and familie_id = v_fam;
  return true;
end $$;

-- Standard-Artikel beenden: in dieser Woche bleibt er stehen, danach kommt er nicht mehr.
create or replace function public.ek_standard_loeschen(p_code text, p_id uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare v_fam uuid := public.ek_familie(p_code);
begin
  if v_fam is null then return null; end if;
  delete from public.ek_artikel where standard_id = p_id and familie_id = v_fam
    and woche <> public.ek_diese_woche() and erledigt_am is null;
  delete from public.ek_standard where id = p_id and familie_id = v_fam;
  return true;
end $$;

-- Rechte: nur die App-Funktionen sind von außen aufrufbar
do $$
declare f regprocedure;
begin
  for f in select p.oid::regprocedure from pg_proc p
           where p.pronamespace = 'public'::regnamespace and p.proname in (
             'ek_familie', 'ek_diese_woche', 'ek_gruenden', 'ek_einladung', 'ek_beitreten', 'ek_stand',
             'ek_speichern', 'ek_abhaken', 'ek_loeschen', 'ek_standard_loeschen')
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    if f::text !~ 'ek_(familie|diese_woche)\(' then
      execute format('grant execute on function %s to anon', f);
    end if;
  end loop;
end $$;
