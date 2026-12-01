-- alteração Pedro: o cenário usava sessão sem nível; os fluxos financeiros agora usam claims AAL2.

do $$
declare
  hoje date := (now() at time zone 'America/Sao_Paulo')::date;
  u uuid := '74a9bd78-fcb3-4274-a2f4-27322939be7f';  -- UID do seu usuário de teste
  c1 public.conta; c2 public.conta; c3 public.conta;
  d1 uuid; r jsonb; s numeric; n int; t text; ag text;
begin
  perform set_config('request.jwt.claims',
                     json_build_object('sub', u, 'role', 'authenticated', 'aal', 'aal2')::text, true);

c1 := public.criar_conta('TESTE Banco A', 'corrente', 500, '260', '1234', '567890', '1');
  assert c1.saldo_disponivel = 500, '1a: saldo inicial deveria ser 500';
  select count(*) into n from public.movimentacao_conta
   where conta_id = c1.id and motivo = 'saldo_inicial' and valor = 500;
  assert n = 1, '1b: deveria existir 1 lançamento de saldo inicial, existem ' || n;

 
  c2 := public.criar_conta('TESTE Caixa', 'caixa');
  assert c2.saldo_disponivel = 0 and c2.tipo = 'caixa', '2a: caixa deveria ter saldo 0';
  select count(*) into n from public.movimentacao_conta where conta_id = c2.id;
  assert n = 0, '2b: saldo zero não deveria gerar lançamento';

  
  begin
    perform public.criar_conta('  teste banco a ');
    assert false, 'deveria ter falhado';
  exception when others then
    assert sqlerrm like '%nome_ja_existe%', '3: erro inesperado: ' || sqlerrm;
  end;

  
  begin
    perform public.criar_conta('TESTE X', 'poupanca2');
    assert false, 'deveria ter falhado';
  exception when others then
    assert sqlstate = '23514', '4: esperado 23514, veio ' || sqlstate || ' ' || sqlerrm;
  end;

  c1 := public.editar_conta(c1.id, 'TESTE Banco A2', 'poupanca', null, null, null, null);
  assert c1.nome = 'TESTE Banco A2' and c1.tipo = 'poupanca', '5a: nome/tipo não mudaram';
  assert c1.saldo_disponivel = 500, '5b: editar não pode mexer no saldo';
  assert c1.agencia = '1234', '5c: campo enviado como null deveria ficar como estava';
  c1 := public.editar_conta(c1.id, null, null, null, '', null, null);
  assert c1.agencia is null, '5d: campo enviado como vazio deveria ser limpo';

  begin
    perform public.editar_conta(c1.id, 'TESTE Caixa');
    assert false, 'deveria ter falhado';
  exception when others then
    assert sqlerrm like '%nome_ja_existe%', '6: erro inesperado: ' || sqlerrm;
  end;

  -- 7) conta com despesa PENDENTE não pode ser excluída
  r := public.criar_despesa(c1.id, 'Luz', 200, hoje + 1, 'Contas');
  d1 := (r->'despesa'->>'id')::uuid;
  begin
    perform public.excluir_conta(c1.id);
    assert false, 'deveria ter falhado';
  exception when others then
    assert sqlerrm like '%conta_com_pendencias%', '7: erro inesperado: ' || sqlerrm;
  end;

  -- alteração Pedro: o cenário excluía a conta com saldo 300; agora quita 500 e verifica exclusão com saldo zero.
  -- Quita o valor total do saldo antes de excluir.
  perform public.editar_despesa(d1, null, 500);
  perform public.pagar_despesa(d1);
  c1 := public.excluir_conta(c1.id);
  assert c1.deleted_at is not null, '8a: conta deveria estar excluída';
  c1 := public.excluir_conta(c1.id);
  select saldo_disponivel into s from public.conta where id = c1.id;
  assert s = 0, '8b: saldo deveria continuar zero (500 - 500), deu ' || s;

  -- 9) conta excluída: não edita e não aceita novos lançamentos
  begin
    perform public.editar_conta(c1.id, 'qualquer');
    assert false, 'deveria ter falhado';
  exception when others then
    assert sqlerrm like '%estado_invalido%', '9a: erro inesperado: ' || sqlerrm;
  end;
  begin
    perform public.criar_despesa(c1.id, 'Teste', 10, hoje + 2, 'Contas');
    assert false, 'deveria ter falhado';
  exception when others then
    assert sqlerrm like '%conta_nao_encontrada%', '9b: erro inesperado: ' || sqlerrm;
  end;

  c1 := public.restaurar_conta(c1.id);
  c1 := public.restaurar_conta(c1.id);
  assert c1.deleted_at is null, '10: conta deveria estar ativa';

  c1 := public.excluir_conta(c1.id);
  c3 := public.criar_conta('TESTE Banco A2');     -- o nome ficou livre enquanto c1 estava excluída
  begin
    perform public.restaurar_conta(c1.id);
    assert false, 'deveria ter falhado';
  exception when others then
    assert sqlerrm like '%nome_ja_existe%', '11: erro inesperado: ' || sqlerrm;
  end;

  select coalesce(sum(valor), 0) into s from public.movimentacao_conta where conta_id = c1.id;
  -- alteração Pedro: a soma esperada do ledger era 300; agora deve ser zero após a quitação necessária para excluir a conta.
  assert s = 0, '12: soma do ledger deveria ser zero, deu ' || s;

  raise exception 'OK: todos os 12 cenários passaram (alterações revertidas de propósito)';
end $$;
