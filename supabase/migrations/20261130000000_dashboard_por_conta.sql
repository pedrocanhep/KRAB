-- Dashboard com filtro opcional por conta (seletor global de conta da Home).
-- Sem p_conta_id o resultado é o mesmo de antes (consolidado das contas ativas).
-- Aplicar depois de 20261108000000_regras_receitas_contas.sql.

-- A assinatura muda; se a antiga ficasse, dashboard() sem argumentos ficaria ambíguo no PostgREST.
drop function if exists public.dashboard(date);

create function public.dashboard(p_hoje date default null, p_conta_id uuid default null)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  with p as (
    select coalesce(p_hoje, (now() at time zone 'America/Sao_Paulo')::date) as hoje
  ),
  -- Sem filtro: só contas ativas. Com filtro: a conta pedida (como no extrato, mesmo se excluída).
  -- O RLS (security invoker) garante que só entram contas do próprio usuário.
  contas as (
    select c.id, c.saldo_disponivel, c.deleted_at
      from public.conta c
     where (p_conta_id is null and c.deleted_at is null) or c.id = p_conta_id
  ),
  mov as (
    select m.* from public.movimento_financeiro m
     where m.conta_id in (select id from contas)
  ),
  e30 as (
    select coalesce(sum(m.valor), 0) as total, count(*) as quantidade
      from mov m, p
     where m.tipo = 'receita' and m.data between p.hoje - 29 and p.hoje
  ),
  s30 as (
    select coalesce(-sum(m.valor), 0) as total, count(*) as quantidade
      from mov m, p
     where m.tipo = 'despesa' and m.data between p.hoje - 29 and p.hoje
  ),
  mes as (
    select coalesce(sum(m.valor) filter (where m.tipo = 'receita'), 0) as receitas,
           coalesce(-sum(m.valor) filter (where m.tipo = 'despesa'), 0) as despesas
      from mov m, p
     where date_trunc('month', m.data) = date_trunc('month', p.hoje)
  ),
  pend as (
    select d.id, d.descricao, d.valor, d.categoria, d.data_vencimento
      from public.despesa d
     where d.status = 'pendente' and d.deleted_at is null
       and d.conta_id in (select id from contas)
  ),
  alertas as (
    select pe.id, pe.descricao, pe.valor, pe.data_vencimento,
           case when pe.data_vencimento < p.hoje then 'vencida'
                when pe.data_vencimento = p.hoje then 'hoje'
                else 'proxima' end as situacao
      from pend pe, p
     where pe.data_vencimento <= p.hoje + 7
     order by pe.data_vencimento, pe.id
     limit 10
  ),
  recentes as (
    select m.id, m.tipo, m.descricao, m.categoria, m.valor, m.data, m.created_at
      from mov m, p
     where m.data <= p.hoje
     order by m.data desc, m.created_at desc, m.id
     limit 8
  )
  select jsonb_build_object(
    'hoje', (select hoje from p),
    'conta_id', p_conta_id,
    'saldo_total', (select coalesce(sum(saldo_disponivel), 0) from contas),
    'contas_ativas', (select count(*) from contas where deleted_at is null),
    'entradas_30d', (select to_jsonb(e30) from e30),
    'saidas_30d', (select to_jsonb(s30) from s30),
    'mes', (select to_jsonb(mes) from mes),
    'a_pagar', (select jsonb_build_object('total', coalesce(sum(valor), 0), 'quantidade', count(*)) from pend),
    'proximo_vencimento', (
      select to_jsonb(x) from (
        select pe.id, pe.descricao, pe.valor, pe.data_vencimento
          from pend pe, p
         where pe.data_vencimento >= p.hoje
         order by pe.data_vencimento, pe.id
         limit 1
      ) x
    ),
    'alertas', coalesce((select jsonb_agg(to_jsonb(a) order by a.data_vencimento, a.id) from alertas a), '[]'::jsonb),
    'movimentacoes_recentes', coalesce((
      select jsonb_agg(to_jsonb(r) order by r.data desc, r.created_at desc, r.id) from recentes r
    ), '[]'::jsonb)
  );
$$;

revoke all on function public.dashboard(date, uuid) from public, anon;
grant execute on function public.dashboard(date, uuid) to authenticated;