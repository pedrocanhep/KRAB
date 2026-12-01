begin;

-- alteração Pedro: exercita datas novas nas RPCs e simula registros de antes da migration.
create function pg_temp.esperar_erro_data(comando text, mensagem text, estado text default 'P0001')
returns void language plpgsql as $$
begin
  begin
    execute comando;
  exception when others then
    assert sqlstate = estado, 'SQLSTATE inesperado: ' || sqlstate || ' - ' || sqlerrm;
    assert mensagem is null or sqlerrm = mensagem, 'Erro inesperado: ' || sqlerrm;
    return;
  end;
  raise exception 'A operação deveria ter sido rejeitada: %', comando;
end;
$$;

do $$
declare
  u uuid := '74a9bd78-fcb3-4274-a2f4-27322939be7f';
  hoje date := (now() at time zone 'America/Sao_Paulo')::date;
  minima date := (hoje - interval '6 months')::date;
  maxima_vencimento date := (hoje + interval '10 years')::date;
  antiga date := minima - 10;
  c uuid;
  r public.receita;
  d uuid;
  paga uuid;
  dia date;
  saldo numeric;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated', 'aal', 'aal2')::text, true);
  c := (public.criar_conta('TESTE Limites temporais', 'corrente', 1000)).id;

  for dia in select unnest(array[minima, hoje]) loop
    r := public.criar_receita(c, 'Limite de recebimento', 10, dia, 'Teste');
    assert r.data_recebimento = dia;
    assert (public.editar_receita(r.id, p_data => case when dia = minima then hoje else minima end)).data_recebimento
      = case when dia = minima then hoje else minima end;

    d := (public.criar_despesa(c, 'Limite de pagamento', 3, hoje, 'Teste')->'despesa'->>'id')::uuid;
    assert (public.pagar_despesa(d, dia)->'despesa'->>'data_pagamento')::date = dia;
  end loop;

  for dia in select unnest(array[minima, maxima_vencimento]) loop
    d := (public.criar_despesa(c, 'Limite de vencimento', 3, dia, 'Teste')->'despesa'->>'id')::uuid;
    assert (select data_vencimento from public.despesa where id = d) = dia;
    assert (public.editar_despesa(d, p_vencimento => case when dia = minima then maxima_vencimento else minima end)
      ->'despesa'->>'data_vencimento')::date = case when dia = minima then maxima_vencimento else minima end;
  end loop;

  select saldo_disponivel into saldo from public.conta where id = c;
  for dia in select unnest(array[minima - 1, hoje + 1]) loop
    perform pg_temp.esperar_erro_data(format('select public.criar_receita(%L, %L, 1, %L, %L)', c, 'Fora', dia, 'Teste'), 'data_recebimento_invalida');
    perform pg_temp.esperar_erro_data(format('select public.editar_receita(%L, p_data => %L)', r.id, dia), 'data_recebimento_invalida');
    perform pg_temp.esperar_erro_data(format('select public.pagar_despesa(%L, %L)', d, dia), 'data_pagamento_invalida');
  end loop;
  for dia in select unnest(array[minima - 1, maxima_vencimento + 1]) loop
    perform pg_temp.esperar_erro_data(format('select public.criar_despesa(%L, %L, 1, %L, %L)', c, 'Fora', dia, 'Teste'), 'data_vencimento_invalida');
    perform pg_temp.esperar_erro_data(format('select public.editar_despesa(%L, p_vencimento => %L)', d, dia), 'data_vencimento_invalida');
  end loop;
  perform pg_temp.esperar_erro_data(format('select public.pagar_despesa(%L, %L)', d, '2026-02-31'), null, '22008');
  assert (select saldo_disponivel from public.conta where id = c) = saldo;
  assert (select status from public.despesa where id = d) = 'pendente';

  -- As datas abaixo simulam dados históricos, sem executar nenhum ajuste na migration.
  paga := (public.criar_despesa(c, 'Paga antes da regra', 3, hoje, 'Teste')->'despesa'->>'id')::uuid;
  perform public.pagar_despesa(paga);
  update public.receita set data_recebimento = antiga where id = r.id;
  update public.despesa set data_vencimento = antiga where id in (d, paga);
  update public.despesa set data_pagamento = antiga where id = paga;

  assert (public.editar_receita(r.id, p_descricao => 'Corrigida')).data_recebimento = antiga;
  assert (public.editar_receita(r.id, p_data => antiga)).data_recebimento = antiga;
  assert (public.editar_despesa(d, p_descricao => 'Corrigida')->'despesa'->>'data_vencimento')::date = antiga;
  assert (public.editar_despesa(d, p_vencimento => antiga)->'despesa'->>'data_vencimento')::date = antiga;
  assert (public.editar_despesa(paga, p_descricao => 'Corrigida')->'despesa'->>'data_pagamento')::date = antiga;
  assert (public.pagar_despesa(paga, antiga)->'despesa'->>'data_pagamento')::date = antiga;
  assert (public.pagar_despesa(d)->'despesa'->>'data_pagamento')::date = hoje;
  assert (select data_vencimento from public.despesa where id = d) = antiga;
  assert (public.editar_receita(r.id, p_data => minima)).data_recebimento = minima;
  assert (public.editar_despesa(d, p_vencimento => maxima_vencimento)->'despesa'->>'data_vencimento')::date = maxima_vencimento;
end;
$$;

rollback;
