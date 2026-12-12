-- Restaura planos gratuitos e mantém vitalícios ativados sem limite mensal.
begin;

-- Remove a política de liberação geral, caso tenha sido aplicada.
drop trigger if exists enforce_unlimited_lifetime on public.user_entitlements;
drop trigger if exists grant_new_account_lifetime on auth.users;
alter table public.user_entitlements alter column plan set default 'free';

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

-- Desfaz somente a liberação indevida aplicada às 14:33:59 UTC em 12/12/2026.
-- O timestamp identifica a alteração; uma ativação posterior/pagamento é preservada.
update public.user_entitlements
set plan = 'free',
    lifetime_unlocked_at = null,
    updated_at = now()
where plan = 'lifetime'
  and payment_ref is null
  and lifetime_unlocked_at = timestamptz '2026-12-12 14:33:59.019407+00';

commit;
