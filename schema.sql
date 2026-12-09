-- Biblioteca: estrutura do banco (rode uma vez no SQL Editor do Supabase)

create table if not exists public.members (
  email text primary key,
  is_owner boolean not null default false,
  added_at timestamptz not null default now()
);

create table if not exists public.books (
  id text primary key default gen_random_uuid()::text,
  title text not null,
  author text not null default '',
  read boolean not null default false,
  cover_url text,
  cover_checked boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create or replace function public.is_member() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.members where lower(email) = lower(auth.jwt() ->> 'email'));
$$;

create or replace function public.is_owner() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.members where lower(email) = lower(auth.jwt() ->> 'email') and is_owner);
$$;

alter table public.books enable row level security;
alter table public.members enable row level security;

drop policy if exists "membros leem livros" on public.books;
drop policy if exists "membros criam livros" on public.books;
drop policy if exists "membros editam livros" on public.books;
drop policy if exists "membros apagam livros" on public.books;
create policy "membros leem livros" on public.books for select to authenticated using (public.is_member());
create policy "membros criam livros" on public.books for insert to authenticated with check (public.is_member());
create policy "membros editam livros" on public.books for update to authenticated using (public.is_member()) with check (public.is_member());
create policy "membros apagam livros" on public.books for delete to authenticated using (public.is_member());

drop policy if exists "membros veem membros" on public.members;
drop policy if exists "dona adiciona membros" on public.members;
drop policy if exists "dona remove membros" on public.members;
create policy "membros veem membros" on public.members for select to authenticated using (public.is_member());
create policy "dona adiciona membros" on public.members for insert to authenticated with check (public.is_owner());
create policy "dona remove membros" on public.members for delete to authenticated using (public.is_owner() and not is_owner);

-- Fotos de capa enviadas pelo app
insert into storage.buckets (id, name, public) values ('covers', 'covers', true)
  on conflict (id) do nothing;
drop policy if exists "membros enviam capas" on storage.objects;
create policy "membros enviam capas" on storage.objects for insert to authenticated
  with check (bucket_id = 'covers' and public.is_member());

-- Permissões de acesso pela API (projetos novos do Supabase não liberam sozinhos)
grant usage on schema public to authenticated;
grant select, insert, update, delete on public.books, public.members to authenticated;
grant execute on function public.is_member(), public.is_owner() to authenticated;
