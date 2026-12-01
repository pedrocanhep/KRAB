begin;

-- alteração Pedro: categoria apenas ordenava ou agrupava; filtra no banco antes da paginação e dos totais, preservando o saldo final integral.

create or replace function public.extrato(
  p_de date,
  p_ate date,
  p_conta_id uuid,
  p_tipo text,
  p_ordem text,
  p_limit int,
  p_offset int,
  p_categoria text
)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
begin
  perform krab_private.exigir_aal2();
  return (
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
       and (p_categoria is null or lower(btrim(m.categoria)) = lower(btrim(p_categoria)))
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
      )
  );
end;
$$;

revoke all on function public.extrato(date, date, uuid, text, text, int, int, text) from public, anon, authenticated;
grant execute on function public.extrato(date, date, uuid, text, text, int, int, text) to authenticated;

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
  select public.extrato(p_de, p_ate, p_conta_id, p_tipo, p_ordem, p_limit, p_offset, null);
$$;

create or replace function public.relatorio_categorias(
  p_tipo text,
  p_de date,
  p_ate date,
  p_conta_id uuid,
  p_categoria text
)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
begin
  perform krab_private.exigir_aal2();
  return (
    with base as (
        select m.categoria, abs(m.valor) as valor
          from public.movimento_financeiro m
          join public.conta c on c.id = m.conta_id
         where m.tipo = case when p_tipo = 'receitas' then 'receita' else 'despesa' end
           and m.data between p_de and p_ate
       and (p_categoria is null or lower(btrim(m.categoria)) = lower(btrim(p_categoria)))
           and (p_conta_id is null or m.conta_id = p_conta_id)
           and (p_conta_id is not null or c.deleted_at is null)
      ),
      tot as (
        select coalesce(sum(valor), 0) as total, count(*) as quantidade from base
      ),
      cat as (
        select categoria, sum(valor) as total, count(*) as quantidade
          from base group by categoria
      )
      select jsonb_build_object(
        'tipo', p_tipo,
        'periodo', jsonb_build_object('de', p_de, 'ate', p_ate),
        'total', (select total from tot),
        'quantidade', (select quantidade from tot),
        'categorias', coalesce((
          select jsonb_agg(
                   jsonb_build_object(
                     'categoria', cat.categoria,
                     'total', cat.total,
                     'quantidade', cat.quantidade,
                     'percentual', case when t.total = 0 then 0
                                        else round(cat.total * 100 / t.total, 2) end)
                   order by cat.total desc, cat.categoria)
            from cat, tot t
        ), '[]'::jsonb),
        'a_pagar', case when p_tipo = 'despesas' then (
          select jsonb_build_object('total', coalesce(sum(d.valor), 0), 'quantidade', count(*))
            from public.despesa d
            join public.conta c on c.id = d.conta_id
           where d.status = 'pendente' and d.deleted_at is null
             and d.data_vencimento between p_de and p_ate
       and (p_categoria is null or lower(btrim(d.categoria)) = lower(btrim(p_categoria)))
             and (p_conta_id is null or d.conta_id = p_conta_id)
             and (p_conta_id is not null or c.deleted_at is null)
        ) end
      )
  );
end;
$$;

revoke all on function public.relatorio_categorias(text, date, date, uuid, text) from public, anon, authenticated;
grant execute on function public.relatorio_categorias(text, date, date, uuid, text) to authenticated;

create or replace function public.relatorio_categorias(
  p_tipo text,
  p_de date,
  p_ate date,
  p_conta_id uuid default null
)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select public.relatorio_categorias(p_tipo, p_de, p_ate, p_conta_id, null);
$$;

notify pgrst, 'reload schema';
commit;
