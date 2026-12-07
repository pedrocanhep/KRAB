-- alteração Pedro: os testes locais não cobriam os saldos A/B e pendências da banca no mesmo fluxo.
begin;
insert into auth.users (id) values
  ('b2000000-0000-4000-8000-000000000001'),
  ('b2000000-0000-4000-8000-000000000002');

set local role authenticated;
select set_config('request.jwt.claims', '{"aal":"aal2","sub":"b2000000-0000-4000-8000-000000000001"}', true);

do $$
declare
  hoje date := (now() at time zone 'America/Sao_Paulo')::date;
  a public.conta;
  b public.conta;
  sem_movimento public.conta;
  r public.receita;
  d uuid;
  j jsonb;
begin
  a := public.criar_conta('Conta A', 'caixa', 1000);
  b := public.criar_conta('Conta B', 'caixa', 2000);
  sem_movimento := public.criar_conta('Conta sem lançamentos', 'caixa', 0);
  r := public.criar_receita(a.id, 'Receita A', 500, hoje, 'Entradas', 'receita-a');
  assert (public.criar_receita(a.id, 'Receita A', 500, hoje, 'Entradas', 'receita-a')).id = r.id;

  d := (public.criar_despesa(a.id, 'Despesa A', 200, hoje + 8, 'Contas', 'despesa-a')->'despesa'->>'id')::uuid;
  assert (public.criar_despesa(a.id, 'Despesa A', 200, hoje + 8, 'Contas', 'despesa-a')->'despesa'->>'id')::uuid = d;
  j := public.dashboard(hoje, a.id);
  assert (j->>'saldo_total')::numeric = 1500;
  assert (j->'a_pagar'->>'total')::numeric = 200;
  assert (j->'a_pagar'->>'quantidade')::numeric = 1;
  assert j->'proximo_vencimento'->>'descricao' = 'Despesa A';
  assert jsonb_array_length(j->'alertas') = 0, 'Vencimento fora do horizonte de 7 dias';
  assert not exists (
    select from public.movimentacao_conta where origem_tipo = 'despesa' and origem_id = d
  ), 'Pendência não deve movimentar a conta';
  assert (public.relatorio_categorias('despesas', hoje, hoje, a.id)->>'total')::numeric = 0;

  perform public.editar_despesa(d, p_conta_id := b.id);
  assert (public.dashboard(hoje, a.id)->'a_pagar'->>'total')::numeric = 0;
  assert (public.dashboard(hoje, b.id)->'a_pagar'->>'total')::numeric = 200;
  perform public.editar_despesa(d, p_conta_id := a.id);
  perform public.pagar_despesa(d, hoje);
  perform public.pagar_despesa(d, hoje);
  assert (select count(*) from public.movimentacao_conta where origem_tipo = 'despesa' and origem_id = d) = 1;

  j := public.dashboard(hoje, a.id);
  assert (j->>'saldo_total')::numeric = 1300;
  assert (j->'a_pagar'->>'total')::numeric = 0;
  assert (j->'saidas_30d'->>'total')::numeric = 200;
  assert (public.relatorio_categorias('despesas', hoje, hoje, a.id)->>'total')::numeric = 200;
  assert (public.relatorio_categorias('despesas', hoje + 8, hoje + 8, a.id)->>'total')::numeric = 0;

  perform public.criar_receita(b.id, 'Receita B', 300, hoje, 'Entradas');
  perform public.pagar_despesa(
    (public.criar_despesa(b.id, 'Despesa B', 100, hoje, 'Contas')->'despesa'->>'id')::uuid, hoje
  );
  assert (public.dashboard(hoje, b.id)->>'saldo_total')::numeric = 2200;
  assert (public.dashboard(hoje)->>'saldo_total')::numeric = 3500;
  assert (public.dashboard(hoje, sem_movimento.id)->>'saldo_total')::numeric = 0;
  assert (public.extrato(hoje, hoje)->'totais'->>'entradas')::numeric = 800;
  assert (public.extrato(hoje, hoje)->'totais'->>'saidas')::numeric = 300;
  assert (public.extrato(hoje, hoje)->>'saldo_final')::numeric = 3500;

  perform public.editar_receita(r.id, p_valor := 510);
  perform public.editar_despesa(d, p_valor := 230);
  assert (public.dashboard(hoje, a.id)->>'saldo_total')::numeric = 1280;
  perform public.excluir_despesa(d);
  assert (public.dashboard(hoje, a.id)->>'saldo_total')::numeric = 1510;
  perform public.restaurar_despesa(d);
  assert (public.dashboard(hoje, a.id)->>'saldo_total')::numeric = 1280;
  perform public.excluir_receita(r.id);
  assert (public.dashboard(hoje, a.id)->>'saldo_total')::numeric = 770;
  perform public.restaurar_receita(r.id);
  assert (public.dashboard(hoje, a.id)->>'saldo_total')::numeric = 1280;

  perform set_config('request.jwt.claims', '{"aal":"aal2","sub":"b2000000-0000-4000-8000-000000000002"}', true);
  assert not exists (select from public.movimentacao_conta where conta_id = a.id);
  assert (public.dashboard(hoje, a.id)->>'saldo_total')::numeric = 0;
  assert (public.relatorio_categorias('despesas', hoje, hoje, a.id)->>'total')::numeric = 0;
end
$$;
rollback;
