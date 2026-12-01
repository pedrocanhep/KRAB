create or replace function public.extrato(
  p_de date,
  p_ate date,
  p_conta_id uuid default null,
  p_tipo text default 'todos',          -- todos | receitas | despesas
  p_ordem text default 'data',          -- data | categoria
  p_limit int default 100,
  p_offset int default 0
)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  with contas as (
    select c.id, c.nome, c.saldo_disponivel
      from public.conta c
     where (p_conta_id is null and c.deleted_at is null) or c.id = p_conta_id
  ),
  base as (
    select m.id, m.tipo, m.data, m.descricao, m.categoria, m.valor,
           m.conta_id, c.nome as conta_nome, m.created_at
      from public.movimento_financeiro m
      join contas c on c.id = m.conta_id
     where m.data between p_de and p_ate
       and (p_tipo = 'todos'
            or (p_tipo = 'receitas' and m.tipo = 'receita')
            or (p_tipo = 'despesas' and m.tipo = 'despesa'))
  ),
  tot as (
    select coalesce(sum(valor) filter (where valor > 0), 0) as entradas,
           coalesce(-sum(valor) filter (where valor < 0), 0) as saidas,
           coalesce(sum(valor), 0) as saldo_periodo,
           count(*) as quantidade
      from base
  )
  select jsonb_build_object(
    'periodo', jsonb_build_object('de', p_de, 'ate', p_ate),
    'saldo_atual', (select coalesce(sum(c.saldo_disponivel), 0) from contas c),
    -- alteração Pedro: o extrato tinha só o saldo atual e o resultado do filtro; agora inclui o saldo final pela data financeira.
    'saldo_final', (
      select coalesce(sum(m.valor), 0)
        from public.movimento_financeiro m
        join contas c on c.id = m.conta_id
       where m.data <= p_ate
    ) + (
      select coalesce(sum(a.valor), 0)
        from public.movimentacao_conta a
        join contas c on c.id = a.conta_id
       where a.origem_tipo = 'ajuste'
         and a.motivo = 'saldo_inicial'
         and (a.created_at at time zone 'America/Sao_Paulo')::date <= p_ate
    ),
    'totais', (select to_jsonb(tot) from tot),
    'itens', coalesce((
      select jsonb_agg(to_jsonb(x) - 'ord' order by x.ord)
        from (
          select b.*,
                 row_number() over (
                   order by case when p_ordem = 'categoria' then b.categoria end,
                            b.data, b.created_at, b.id, b.tipo
                 ) as ord
            from base b
        ) x
       where x.ord > p_offset and x.ord <= p_offset::bigint + p_limit
    ), '[]'::jsonb)
  );
$$;
