-- alteração Pedro: o cenário usava sessão sem nível; os fluxos financeiros agora usam claims AAL2.
-- alteração Pedro: os cenários anteriores não cobriam saldo histórico e isolamento do dashboard; estes usam dois usuários sintéticos.
begin;

insert into auth.users (id, raw_user_meta_data) values
  ('b1000000-0000-4000-8000-000000000001', '{"nome":"Titular"}'),
  ('b1000000-0000-4000-8000-000000000002', '{"nome":"Vizinho"}');

set local role authenticated;
select set_config('request.jwt.claims', '{"aal":"aal2","sub":"b1000000-0000-4000-8000-000000000001"}', true);

do $$
declare
  c public.conta;
  outra public.conta;
  r public.receita;
  d uuid;
  hoje date := (now() at time zone 'America/Sao_Paulo')::date;
  texto text := 'Venda d''água & <varejo>';
  j jsonb;
begin
  c := public.criar_conta('Caixa de teste da homologação', 'caixa', 100);
  outra := public.criar_conta('Outra conta de teste', 'caixa', 300);

  r := public.criar_receita(c.id, texto, 120, hoje - 5, 'Serviços');
  perform public.criar_receita(c.id, 'Receita posterior ao corte', 7, hoje, 'Vendas');
  perform public.criar_receita(outra.id, 'Receita da outra conta', 50, hoje - 4, 'Vendas');
  d := (public.criar_despesa(c.id, 'Despesa paga', 25, hoje - 3, 'Contas')->'despesa'->>'id')::uuid;
  perform public.pagar_despesa(d, hoje - 3);
  perform public.criar_despesa(c.id, 'Alerta da conta', 8, hoje + 1, 'Contas');
  perform public.criar_despesa(outra.id, 'Alerta da outra conta', 9, hoje + 1, 'Contas');

  j := public.extrato(hoje - 4, hoje - 1, c.id, 'despesas', 'categoria');
  assert (j->>'saldo_final')::numeric = 95, 'Saldo final deve incluir a receita anterior ao início, inclusive com filtro de despesas';
  assert (j->'totais'->>'saldo_periodo')::numeric = -25, 'Resultado do período deve refletir o filtro';
  assert (j->>'saldo_atual')::numeric = 202, 'Saldo disponível inclui a abertura e movimentações posteriores ao corte';
  assert (public.extrato(hoje, hoje, c.id)->>'saldo_final')::numeric = 202, 'No fechamento do dia o saldo inclui a abertura';

  j := public.dashboard(hoje, c.id);
  assert (j->>'saldo_total')::numeric = 202;
  assert (j->'entradas_30d'->>'total')::numeric = 127;
  assert (j->'saidas_30d'->>'total')::numeric = 25;
  assert (j->'a_pagar'->>'total')::numeric = 8;
  assert j->'proximo_vencimento'->>'descricao' = 'Alerta da conta';
  assert jsonb_array_length(j->'alertas') = 1;
  assert jsonb_array_length(j->'movimentacoes_recentes') = 3;
  assert j->'movimentacoes_recentes'->2->>'descricao' = texto, 'A descrição deve ser devolvida como dado';

  perform set_config('request.jwt.claims', '{"aal":"aal2","sub":"b1000000-0000-4000-8000-000000000002"}', true);
  assert not exists (select 1 from public.conta where id = c.id);
  assert not exists (select 1 from public.receita where id = r.id);
  assert not exists (select 1 from public.despesa where id = d);
  assert not exists (select 1 from public.movimento_financeiro where conta_id = c.id);
  assert not exists (select 1 from public.movimentacao_conta where conta_id = c.id);
  assert not exists (select 1 from public.perfil where nome = 'Titular');
  assert (public.dashboard(hoje, c.id)->>'saldo_total')::numeric = 0;
  assert jsonb_array_length(public.extrato(hoje - 30, hoje, c.id)->'itens') = 0;
  assert (public.relatorio_categorias('receitas', hoje - 30, hoje, c.id)->>'total')::numeric = 0;
  begin
    perform public.editar_receita(r.id, 'Tentativa de outro usuário');
    assert false, 'RPC de edição deve recusar usuário diferente';
  exception when raise_exception then
    assert sqlerrm = 'receita_nao_encontrada';
  end;
end $$;

set local role anon;
do $$
begin
  assert not has_table_privilege(current_user, 'public.conta', 'select');
  assert not has_function_privilege(current_user, 'public.dashboard(date,uuid)', 'execute');
  assert not has_function_privilege('authenticated', 'public.gerar_ocorrencias_todas()', 'execute');
  assert not has_function_privilege('authenticated', 'public.gerar_ocorrencias_interno(uuid,date)', 'execute');
end $$;
rollback;
