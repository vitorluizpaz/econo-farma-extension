-- Execute este script no SQL Editor do seu projeto Supabase.
-- Ele cria dados por usuário, teste gratuito e Acesso Vitalício ilimitado após ativação,
-- trava anti-burla por dispositivo e a função de exclusão da própria conta.

create table if not exists public.user_states (
  user_id uuid primary key references auth.users(id) on delete cascade,
  cep text not null default '88010000',
  radius_km numeric not null default 0,
  show_all_stores boolean not null default false,
  medications jsonb not null default '[]'::jsonb,
  enabled_stores jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

alter table public.user_states
  add column if not exists radius_km numeric not null default 0;

alter table public.user_states enable row level security;

grant usage on schema public to authenticated;
grant select, insert, update, delete on table public.user_states to authenticated;

drop policy if exists "Usuário lê apenas os próprios dados" on public.user_states;
create policy "Usuário lê apenas os próprios dados"
  on public.user_states
  for select
  using (auth.uid() = user_id);

drop policy if exists "Usuário cria apenas os próprios dados" on public.user_states;
create policy "Usuário cria apenas os próprios dados"
  on public.user_states
  for insert
  with check (auth.uid() = user_id);

drop policy if exists "Usuário atualiza apenas os próprios dados" on public.user_states;
create policy "Usuário atualiza apenas os próprios dados"
  on public.user_states
  for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "Usuário apaga apenas os próprios dados" on public.user_states;
create policy "Usuário apaga apenas os próprios dados"
  on public.user_states
  for delete
  using (auth.uid() = user_id);

-- ============================================================================
-- Freemium (1 comparação gratuita até 3 medicamentos) + Acesso Vitalício R$ 30
-- ============================================================================

create table if not exists public.user_entitlements (
  user_id uuid primary key references auth.users(id) on delete cascade,
  plan text not null default 'free' check (plan in ('free', 'lifetime')),
  free_comparisons_used integer not null default 0,
  monthly_period text not null default to_char(timezone('America/Sao_Paulo', now()), 'YYYY-MM'),
  monthly_comparisons_used integer not null default 0,
  lifetime_unlocked_at timestamptz,
  payment_ref text,
  updated_at timestamptz not null default now()
);

alter table public.user_entitlements
  add column if not exists monthly_period text not null default to_char(timezone('America/Sao_Paulo', now()), 'YYYY-MM'),
  add column if not exists monthly_comparisons_used integer not null default 0;

alter table public.user_entitlements enable row level security;
grant select on table public.user_entitlements to authenticated;

drop policy if exists "Usuário lê apenas o próprio plano" on public.user_entitlements;
create policy "Usuário lê apenas o próprio plano"
  on public.user_entitlements
  for select
  using (auth.uid() = user_id);

-- Mantém o dispositivo bloqueado mesmo se o usuário apagar a conta ou criar outro e-mail
create table if not exists public.device_trials (
  device_id text primary key,
  used_by_user_id uuid references auth.users(id) on delete set null,
  used_at timestamptz not null default now()
);

alter table public.device_trials enable row level security;

-- Cupons/códigos de ativação vitalícia (suporta limite de usos e data de validade)
create table if not exists public.activation_codes (
  code text primary key,
  redeemed_by uuid references auth.users(id) on delete set null,
  redeemed_at timestamptz,
  max_uses integer not null default 1,
  uses_count integer not null default 0,
  expires_at timestamptz,
  created_at timestamptz not null default now()
);

alter table public.activation_codes
  add column if not exists max_uses integer not null default 1,
  add column if not exists uses_count integer not null default 0,
  add column if not exists expires_at timestamptz;

update public.activation_codes
set uses_count = greatest(uses_count, 1)
where redeemed_by is not null and uses_count = 0;

alter table public.activation_codes enable row level security;

drop function if exists public.get_my_entitlement(text);
create or replace function public.get_my_entitlement(p_device_id text default null)
returns table (
  plan text,
  free_comparisons_used integer,
  device_trial_used boolean,
  lifetime_unlocked_at timestamptz,
  monthly_period text,
  monthly_comparisons_used integer
)
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  uid uuid := auth.uid();
  ent public.user_entitlements%rowtype;
  dev_used boolean := false;
  cur_period text := to_char(timezone('America/Sao_Paulo', now()), 'YYYY-MM');
begin
  if uid is null then
    raise exception 'Not authenticated';
  end if;

  insert into public.user_entitlements (user_id, monthly_period, monthly_comparisons_used)
  values (uid, cur_period, 0)
  on conflict (user_id) do nothing;

  select * into ent from public.user_entitlements where user_id = uid;

  if ent.monthly_period is distinct from cur_period then
    update public.user_entitlements
    set monthly_period = cur_period,
        monthly_comparisons_used = 0,
        updated_at = now()
    where user_id = uid
    returning * into ent;
  end if;

  if p_device_id is not null and length(trim(p_device_id)) > 0 then
    select exists(
      select 1 from public.device_trials where device_id = trim(p_device_id)
    ) into dev_used;
  end if;

  return query
    select ent.plan, ent.free_comparisons_used, dev_used, ent.lifetime_unlocked_at, ent.monthly_period, ent.monthly_comparisons_used;
end;
$$;

revoke all on function public.get_my_entitlement(text) from public;
grant execute on function public.get_my_entitlement(text) to authenticated;

create or replace function public.consume_lifetime_comparison(p_monthly_limit integer default null)
returns table (
  monthly_period text,
  monthly_comparisons_used integer
)
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  uid uuid := auth.uid();
  cur_period text := to_char(timezone('America/Sao_Paulo', now()), 'YYYY-MM');
  ent public.user_entitlements%rowtype;
begin
  if uid is null then
    raise exception 'Not authenticated';
  end if;

  select * into ent from public.user_entitlements where user_id = uid for update;
  if not found or ent.plan <> 'lifetime' then
    raise exception 'Conta sem Acesso Vitalício ativo.';
  end if;

  -- Parâmetro legado ignorado. Não consome cota nem promove contas gratuitas.
  -- Zero evita o bloqueio local de 20/mês em versões antigas já instaladas.
  update public.user_entitlements
  set monthly_period = cur_period,
      monthly_comparisons_used = 0,
      updated_at = now()
  where user_id = uid
  returning * into ent;

  return query select ent.monthly_period, ent.monthly_comparisons_used;
end;
$$;

revoke all on function public.consume_lifetime_comparison(integer) from public;
grant execute on function public.consume_lifetime_comparison(integer) to authenticated;

create or replace function public.consume_free_trial(p_device_id text default null)
returns void
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  uid uuid := auth.uid();
  clean_dev text := nullif(trim(coalesce(p_device_id, '')), '');
begin
  if uid is null then
    raise exception 'Not authenticated';
  end if;

  insert into public.user_entitlements (user_id, free_comparisons_used, updated_at)
  values (uid, 1, now())
  on conflict (user_id) do update
    set free_comparisons_used = greatest(public.user_entitlements.free_comparisons_used, 1),
        updated_at = now();

  if clean_dev is not null then
    insert into public.device_trials (device_id, used_by_user_id, used_at)
    values (clean_dev, uid, now())
    on conflict (device_id) do nothing;
  end if;
end;
$$;

revoke all on function public.consume_free_trial(text) from public;
grant execute on function public.consume_free_trial(text) to authenticated;

create or replace function public.redeem_activation_code(p_code text)
returns void
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  uid uuid := auth.uid();
  clean_code text := upper(trim(coalesce(p_code, '')));
  row_rec public.activation_codes%rowtype;
  updated_rows integer := 0;
begin
  if uid is null then
    raise exception 'Not authenticated';
  end if;
  if length(clean_code) < 4 then
    raise exception 'Cupom inválido.';
  end if;

  update public.activation_codes
  set uses_count = uses_count + 1,
      redeemed_by = uid,
      redeemed_at = now()
  where code = clean_code
    and uses_count < greatest(1, max_uses)
    and (expires_at is null or expires_at > now());

  get diagnostics updated_rows = row_count;
  if updated_rows = 0 then
    select * into row_rec from public.activation_codes where code = clean_code;
    if not found then
      raise exception 'Cupom inválido ou não cadastrado.';
    elsif row_rec.expires_at is not null and row_rec.expires_at <= now() then
      raise exception 'Este cupom expirou.';
    else
      raise exception 'Este cupom atingiu o limite de usos.';
    end if;
  end if;

  insert into public.user_entitlements (user_id, plan, lifetime_unlocked_at, payment_ref, updated_at)
  values (uid, 'lifetime', now(), 'code:' || clean_code, now())
  on conflict (user_id) do update
    set plan = 'lifetime',
        lifetime_unlocked_at = coalesce(public.user_entitlements.lifetime_unlocked_at, now()),
        payment_ref = 'code:' || clean_code,
        updated_at = now();
end;
$$;

revoke all on function public.redeem_activation_code(text) from public;
grant execute on function public.redeem_activation_code(text) to authenticated;

create or replace function public.delete_own_account()
returns void
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null then
    raise exception 'Not authenticated';
  end if;

  delete from public.user_states where user_id = uid;
  delete from public.user_entitlements where user_id = uid;
  delete from auth.users where id = uid;
end;
$$;

revoke all on function public.delete_own_account() from public;
grant execute on function public.delete_own_account() to authenticated;

-- Remove a política de liberação geral, caso tenha sido aplicada.
drop trigger if exists enforce_unlimited_lifetime on public.user_entitlements;
drop trigger if exists grant_new_account_lifetime on auth.users;
alter table public.user_entitlements alter column plan set default 'free';
