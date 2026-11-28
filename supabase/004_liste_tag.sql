-- =====================================================================
-- StayChill - TAG DEI LUOGHI + LISTE CONDIVISE (da eseguire DOPO 003_approvazione_spot.sql)
-- Supabase > SQL Editor > New query > incolla tutto > Run.
-- Si può rieseguire senza danni.
--
-- Cosa aggiunge:
--  * tag sui luoghi (natura, vista, panchine, bagni, sicuro di sera, cani ok):
--    ognuno li sceglie insieme al proprio voto; sul luogo compaiono quelli
--    scelti da almeno il 30% di chi l'ha votato
--  * liste di posti: chiunque può crearle (private, con link o pubbliche)
--  * le liste le elimina SOLO l'amministratore; l'autore può modificarle
-- =====================================================================

-- ---------- TAG
alter table public.votes add column if not exists tags text[] not null default '{}';
alter table public.votes drop constraint if exists votes_tags_check;
alter table public.votes add constraint votes_tags_check
  check (tags <@ array['natura', 'vista', 'panchine', 'bagni', 'sera', 'cani']::text[]);

drop view if exists public.place_summary;
create view public.place_summary with (security_invoker = true) as
select
  p.id, p.name, p.lat, p.lng, p.created_by, p.created_at, p.hidden,
  count(v.*) filter (where v.emoji = 1)::int as c1,
  count(v.*) filter (where v.emoji = 2)::int as c2,
  count(v.*) filter (where v.emoji = 3)::int as c3,
  count(v.*) filter (where v.emoji = 4)::int as c4,
  count(v.*)::int as total,
  (
    select v2.emoji from public.votes v2
    where v2.place_id = p.id
    group by v2.emoji
    order by count(*) desc, v2.emoji asc
    limit 1
  ) as winner,
  (select count(*) from public.place_reports r where r.place_id = p.id)::int as reports,
  -- tag scelti da almeno il 30% dei votanti, dal più scelto
  coalesce((
    select array_agg(t.tag order by t.n desc, t.tag)
    from (
      select x.tag, count(*) as n
      from public.votes v3, unnest(v3.tags) as x(tag)
      where v3.place_id = p.id
      group by x.tag
    ) t
    where t.n >= greatest(1, ceil(0.3 * (select count(*) from public.votes v4 where v4.place_id = p.id)))
  ), '{}') as tags
from public.places p
left join public.votes v on v.place_id = p.id
group by p.id;

-- ---------- LISTE
create table if not exists public.lists (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  title text not null check (char_length(title) between 1 and 60),
  description text check (char_length(description) <= 300),
  -- private = solo l'autore; link = chi ha il link; public = tutti (compare in Esplora)
  visibility text not null default 'link' check (visibility in ('private', 'link', 'public')),
  code text not null unique default substr(replace(gen_random_uuid()::text, '-', ''), 1, 12),
  created_at timestamptz not null default now()
);

create table if not exists public.list_items (
  id bigint generated always as identity primary key,
  list_id bigint not null references public.lists(id) on delete cascade,
  place_id bigint references public.places(id) on delete cascade,
  spot_id bigint references public.spots(id) on delete cascade,
  note text check (char_length(note) <= 200),
  position int not null default 0,
  created_at timestamptz not null default now(),
  check ((place_id is null) <> (spot_id is null)),
  unique (list_id, place_id),
  unique (list_id, spot_id)
);

create table if not exists public.list_saves (
  list_id bigint not null references public.lists(id) on delete cascade,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (list_id, user_id)
);

alter table public.lists      enable row level security;
alter table public.list_items enable row level security;
alter table public.list_saves enable row level security;

-- Le liste si leggono dall'app tramite la vista list_feed o la funzione list_by_code.
drop policy if exists "lists read own" on public.lists;
create policy "lists read own" on public.lists for select to authenticated
  using (user_id = auth.uid() or public.is_admin());
drop policy if exists "lists insert" on public.lists;
create policy "lists insert" on public.lists for insert to authenticated
  with check (user_id = auth.uid() and not public.is_banned());
drop policy if exists "lists update own" on public.lists;
create policy "lists update own" on public.lists for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid() and not public.is_banned());
-- Eliminare una lista: SOLO l'amministratore
drop policy if exists "lists delete admin" on public.lists;
create policy "lists delete admin" on public.lists for delete to authenticated
  using (public.is_admin());

drop policy if exists "list_items read own" on public.list_items;
create policy "list_items read own" on public.list_items for select to authenticated
  using (exists (select 1 from public.lists l where l.id = list_id and l.user_id = auth.uid()) or public.is_admin());
drop policy if exists "list_items insert own" on public.list_items;
create policy "list_items insert own" on public.list_items for insert to authenticated
  with check (exists (select 1 from public.lists l where l.id = list_id and l.user_id = auth.uid()) and not public.is_banned());
drop policy if exists "list_items update own" on public.list_items;
create policy "list_items update own" on public.list_items for update to authenticated
  using (exists (select 1 from public.lists l where l.id = list_id and l.user_id = auth.uid()))
  with check (exists (select 1 from public.lists l where l.id = list_id and l.user_id = auth.uid()) and not public.is_banned());
drop policy if exists "list_items delete own" on public.list_items;
create policy "list_items delete own" on public.list_items for delete to authenticated
  using (exists (select 1 from public.lists l where l.id = list_id and l.user_id = auth.uid()) or public.is_admin());

-- Salvataggi: si leggono e cancellano i propri; si aggiungono solo con save_list(codice)
drop policy if exists "list_saves own" on public.list_saves;
create policy "list_saves own" on public.list_saves for select to authenticated using (user_id = auth.uid());
drop policy if exists "list_saves delete own" on public.list_saves;
create policy "list_saves delete own" on public.list_saves for delete to authenticated using (user_id = auth.uid());

-- Vista interna con autore, conteggi e copertina (NON leggibile dall'app)
drop view if exists public.list_feed;
drop view if exists public.list_info;
create view public.list_info as
select l.*, pr.username,
  (select count(*) from public.list_items i where i.list_id = l.id)::int as items,
  (select count(*) from public.list_saves s where s.list_id = l.id)::int as saves,
  (select sp.photo_path from public.list_items i join public.spots sp on sp.id = i.spot_id
    where i.list_id = l.id and sp.approved and not sp.hidden order by i.position, i.id limit 1) as cover
from public.lists l
left join public.profiles pr on pr.id = l.user_id;
revoke all on public.list_info from anon, authenticated;

-- Quello che l'app vede: le proprie liste, quelle pubbliche e quelle salvate
create view public.list_feed as
select f.*, exists (select 1 from public.list_saves s where s.list_id = f.id and s.user_id = auth.uid()) as saved
from public.list_info f
where f.user_id = auth.uid()
   or f.visibility = 'public'
   or public.is_admin()
   or exists (select 1 from public.list_saves s where s.list_id = f.id and s.user_id = auth.uid());
revoke all on public.list_feed from anon;
grant select on public.list_feed to authenticated;

-- Apre una lista dal suo codice (anche quelle "con link")
create or replace function public.list_by_code(c text) returns json
language plpgsql stable security definer set search_path = public as $$
declare l public.lists;
begin
  if auth.uid() is null then return null; end if;
  select * into l from public.lists where code = c;
  if l.id is null then return null; end if;
  if l.visibility = 'private' and l.user_id <> auth.uid() and not public.is_admin() then return null; end if;
  return json_build_object(
    'list', (select row_to_json(f) from (
      select i.*, exists (select 1 from public.list_saves s where s.list_id = i.id and s.user_id = auth.uid()) as saved
      from public.list_info i where i.id = l.id) f),
    'items', coalesce((select json_agg(it order by it.position, it.id) from public.list_items it where it.list_id = l.id), '[]'::json)
  );
end $$;

-- Salva / smetti di salvare una lista (serve il codice, così le liste "con link" restano tali)
create or replace function public.save_list(c text, value boolean) returns void
language plpgsql security definer set search_path = public as $$
declare l public.lists;
begin
  if auth.uid() is null or public.is_banned() then raise exception 'Operazione non consentita'; end if;
  select * into l from public.lists where code = c;
  if l.id is null or (l.visibility = 'private' and l.user_id <> auth.uid()) then raise exception 'Lista non trovata'; end if;
  if value then
    insert into public.list_saves (list_id, user_id) values (l.id, auth.uid()) on conflict do nothing;
  else
    delete from public.list_saves where list_id = l.id and user_id = auth.uid();
  end if;
end $$;

-- ---------- Parole vietate anche nelle liste
create or replace function public.check_banned_words() returns trigger
language plpgsql security definer set search_path = public as $$
declare txt text; hit text;
begin
  if tg_table_name = 'places' then txt := new.name;
  elsif tg_table_name = 'spots' then txt := concat_ws(' ', new.title, new.description);
  elsif tg_table_name = 'profiles' then txt := new.username;
  elsif tg_table_name = 'lists' then txt := concat_ws(' ', new.title, new.description);
  elsif tg_table_name = 'list_items' then txt := new.note;
  end if;
  hit := public.find_banned(txt);
  if hit is not null then
    raise exception 'CONTENUTO_VIETATO' using errcode = 'P0001', hint = 'Il testo contiene parole non consentite';
  end if;
  return new;
end $$;

drop trigger if exists mod_lists on public.lists;
create trigger mod_lists before insert or update of title, description on public.lists
  for each row execute function public.check_banned_words();
drop trigger if exists mod_list_items on public.list_items;
create trigger mod_list_items before insert or update of note on public.list_items
  for each row execute function public.check_banned_words();
