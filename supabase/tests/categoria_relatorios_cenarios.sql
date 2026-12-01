-- alteração Pedro: antes só se testava ordenar/agrupar; cobre filtro antes dos totais, páginas e saldo integral.
begin;
insert into auth.users(id) values ('2a100000-0000-4000-8000-000000000001');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"2a100000-0000-4000-8000-000000000001","role":"authenticated","aal":"aal2"}', true);
do $$
declare
  c uuid := (public.criar_conta('Caixa categorias', 'caixa', 50)).id;
  hoje date := (now() at time zone 'America/Sao_Paulo')::date;
  paga uuid;
  e jsonb;
  r jsonb;
begin
  perform public.criar_receita(c, 'Primeira venda', 30, hoje - 2, 'Vendas');
  perform public.criar_receita(c, 'Segunda venda', 10, hoje - 1, 'Vendas');
  perform public.criar_receita(c, 'Outro grupo', 25, hoje, 'Serviços');
  perform public.criar_despesa(c, 'Pendente do grupo', 13, hoje, 'Vendas');
  perform public.criar_despesa(c, 'Pendente de outro grupo', 16, hoje, 'Contas');
  paga := (public.criar_despesa(c, 'Paga do grupo', 5, hoje, 'Vendas')->'despesa'->>'id')::uuid;
  perform public.pagar_despesa(paga, hoje);

  e := public.extrato(hoje - 2, hoje, c, 'todos', 'data', 1, 1, ' vendas ');
  assert e->'itens'->0->>'descricao' = 'Segunda venda';
  assert (e->'totais'->>'quantidade')::int = 3;
  assert (e->'totais'->>'saldo_periodo')::numeric = 35;
  assert (e->>'saldo_final')::numeric = 110;
  assert (e->>'saldo_atual')::numeric = 110;
  assert jsonb_array_length(e->'itens') = 1;
  assert (public.extrato(hoje - 2, hoje, c)->'totais'->>'quantidade')::int = 4;

  r := public.relatorio_categorias('receitas', hoje - 2, hoje, c, 'vendas');
  assert (r->>'total')::numeric = 40 and (r->>'quantidade')::int = 2;
  assert jsonb_array_length(r->'categorias') = 1;
  assert r->'categorias'->0->>'categoria' = 'Vendas';

  r := public.relatorio_categorias('despesas', hoje, hoje, c, 'vendas');
  assert (r->>'total')::numeric = 5;
  assert (r->'a_pagar'->>'total')::numeric = 13;
  assert (r->'a_pagar'->>'quantidade')::int = 1;

  e := public.extrato(hoje - 2, hoje, c, 'todos', 'categoria', 500, 0, 'Inexistente');
  assert jsonb_array_length(e->'itens') = 0;
  assert (e->>'saldo_final')::numeric = 110;

  perform set_config('request.jwt.claims', '{"sub":"2a100000-0000-4000-8000-000000000001","role":"authenticated","aal":"aal1"}', true);
  begin
    perform public.extrato(hoje, hoje, c, 'todos', 'data', 100, 0, 'Vendas');
    raise exception 'AAL1 pôde chamar o extrato filtrado';
  exception when insufficient_privilege then
    assert sqlerrm = 'aal2_necessario';
  end;
end $$;
rollback;
