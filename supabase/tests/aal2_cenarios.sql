-- alteração Pedro: antes não havia teste de acesso AAL1; cobre as RPCs ativas, RLS e permissões do escopo.
begin;

insert into auth.users (id, raw_user_meta_data) values
  ('a1000000-0000-4000-8000-000000000001', '{"nome":"Titular AAL"}'),
  ('a1000000-0000-4000-8000-000000000002', '{"nome":"Outro AAL"}');
insert into public.conta (id, user_id, nome) values
  ('c1000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000001', 'Caixa AAL');
insert into public.despesa_recorrente (user_id, conta_id, descricao, valor, categoria, frequencia, data_inicio)
  values ('a1000000-0000-4000-8000-000000000001', 'c1000000-0000-4000-8000-000000000001',
          'Recorrência preservada', 1, 'Teste', 'mensal', current_date);

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"a1000000-0000-4000-8000-000000000001","aal":"aal1"}', true);

do $$
declare
  chamada text;
begin
  assert not exists(select 1 from public.conta), 'AAL1 não pode ler a própria conta';
  assert not exists(select 1 from public.perfil), 'AAL1 não pode ler o próprio perfil';
  assert not exists(select 1 from public.movimento_financeiro), 'VIEW não pode expor dados em AAL1';
  foreach chamada in array array[
    'public.criar_conta(null)',
    'public.editar_conta(null)',
    'public.excluir_conta(null)',
    'public.restaurar_conta(null)',
    'public.criar_receita(null,null,null,null,null)',
    'public.editar_receita(null)',
    'public.excluir_receita(null)',
    'public.restaurar_receita(null)',
    'public.criar_despesa(null,null,null,null,null)',
    'public.editar_despesa(null)',
    'public.pagar_despesa(null)',
    'public.excluir_despesa(null)',
    'public.restaurar_despesa(null)',
    'public.salvar_perfil(null)',
    'public.dashboard()',
    'public.extrato(null,null)',
    'public.relatorio_categorias(null,null,null)',
    'public.resumo_desenvolvimento()'
  ] loop
    begin
      execute 'select ' || chamada;
      raise exception 'AAL1 não foi bloqueado em %', chamada;
    exception when insufficient_privilege then
      assert sqlerrm = 'aal2_necessario', format('bloqueio inesperado em %s: %s', chamada, sqlerrm);
    end;
  end loop;
end $$;

select set_config('request.jwt.claims', '{"sub":"a1000000-0000-4000-8000-000000000001","aal":"aal2"}', true);
do $$
declare
  assinatura text;
begin
  assert (select nome from public.perfil) = 'Titular AAL', 'Gatilho de cadastro deve continuar funcionando';
  assert (public.salvar_perfil('Titular atualizado')).nome = 'Titular atualizado';
  assert (public.dashboard()->>'contas_ativas')::int = 1;
  assert not has_table_privilege(current_user, 'public.despesa_recorrente', 'select');
  foreach assinatura in array array[
    'public.criar_despesa_recorrente(uuid,text,numeric,text,text,date,date)',
    'public.editar_despesa_recorrente(uuid,text,numeric,text,uuid,date,boolean)',
    'public.finalizar_despesa_recorrente(uuid)',
    'public.gerar_minhas_ocorrencias()',
    'public.gerar_ocorrencias_interno(uuid,date)',
    'public.gerar_ocorrencias_todas()',
    'public.movimentacoes(uuid,date,date,text,int,int)',
    'public.reconciliar_receita(uuid,text)',
    'public.reconciliar_despesa(uuid,text)',
    'public.montar_resultado_despesa(uuid)',
    'public.criar_perfil_do_usuario()'
  ] loop
    assert not has_function_privilege(current_user, assinatura, 'execute'), assinatura;
    assert not has_function_privilege('anon', assinatura, 'execute'), assinatura;
  end loop;
  if to_regprocedure('public.rls_auto_enable()') is not null then
    assert not has_function_privilege(current_user, 'public.rls_auto_enable()', 'execute');
    assert not has_function_privilege('anon', 'public.rls_auto_enable()', 'execute');
  end if;
end $$;

select set_config('request.jwt.claims', '{"sub":"a1000000-0000-4000-8000-000000000002","aal":"aal2"}', true);
do $$
begin
  assert not exists(select 1 from public.conta), 'AAL2 não permite ler conta alheia';
  begin
    perform public.editar_conta('c1000000-0000-4000-8000-000000000001', 'Tentativa');
    raise exception 'AAL2 não permite editar conta alheia';
  exception when raise_exception then
    assert sqlerrm = 'conta_nao_encontrada';
  end;
end $$;

reset role;
do $$
begin
  assert exists (select 1 from public.despesa_recorrente where descricao = 'Recorrência preservada');
end $$;
rollback;
