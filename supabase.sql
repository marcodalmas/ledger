-- Bilancio personale — tabella per la sincronizzazione su Supabase.
-- Da eseguire una volta in: progetto Supabase → SQL Editor → New query → Run.
-- La tabella contiene solo dati cifrati sul dispositivo: senza la password dell'archivio sono illeggibili.

create table if not exists public.records (
  user_id   uuid not null default auth.uid() references auth.users(id) on delete cascade,
  id        text not null,
  updated   bigint not null,
  deleted   boolean not null default false,
  iv        text not null default '',
  ct        text not null,
  server_ts timestamptz not null default now(),
  primary key (user_id, id)
);

create index if not exists records_user_ts on public.records (user_id, server_ts);

-- Ogni utente vede e modifica solo i propri record.
alter table public.records enable row level security;

drop policy if exists "records_select_own" on public.records;
drop policy if exists "records_insert_own" on public.records;
drop policy if exists "records_update_own" on public.records;
drop policy if exists "records_delete_own" on public.records;
create policy "records_select_own" on public.records for select to authenticated using (auth.uid() = user_id);
create policy "records_insert_own" on public.records for insert to authenticated with check (auth.uid() = user_id);
create policy "records_update_own" on public.records for update to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "records_delete_own" on public.records for delete to authenticated using (auth.uid() = user_id);

grant select, insert, update, delete on public.records to authenticated;
revoke all on public.records from anon;

-- Marca temporale del server a ogni modifica (serve a scaricare solo le novità).
create or replace function public.records_touch() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.server_ts := now();
  return new;
end $$;

drop trigger if exists records_touch on public.records;
create trigger records_touch before insert or update on public.records
for each row execute function public.records_touch();
