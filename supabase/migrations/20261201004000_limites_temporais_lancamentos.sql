begin;

-- alteração Pedro: limites inclusivos de calendário, usando a data local de São Paulo.
create function krab_private.validar_data_lancamento(p_data date, p_tipo text)
returns void
language plpgsql
stable
set search_path = ''
as $$
declare
  v_hoje date := (now() at time zone 'America/Sao_Paulo')::date;
  v_minima date := (v_hoje - interval '6 months')::date;
  v_maxima date := case
    when p_tipo = 'vencimento' then (v_hoje + interval '10 years')::date
    else v_hoje
  end;
begin
  if p_data is null or p_data not between v_minima and v_maxima then
    raise exception 'data_%_invalida', p_tipo;
  end if;
end;
$$;

revoke all on function krab_private.validar_data_lancamento(date, text)
  from public, anon, authenticated;

create or replace function public.criar_receita(
  p_conta_id uuid,
  p_descricao text,
  p_valor numeric,
  p_data date,
  p_categoria text,
  p_chave text default null
)
returns public.receita
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  r public.receita;
  rid uuid;
begin
  if uid is null then raise exception 'nao_autenticado'; end if;
  perform krab_private.exigir_aal2();

  -- 1) trava a conta (também confirma que ela existe, é do usuário e não foi excluída)
  perform 1 from public.conta
   where id = p_conta_id and user_id = uid and deleted_at is null
   for update;
  if not found then raise exception 'conta_nao_encontrada'; end if;

  -- 2) idempotência: se a chave já foi usada, devolve a receita de antes e não grava nada
  if p_chave is not null then
    select receita_id into rid from public.idempotencia where user_id = uid and chave = p_chave;
    if found then
      select * into r from public.receita where id = rid;
      return r;
    end if;
  end if;

  -- alteração Pedro: um cadastro novo deve respeitar a janela de recebimento.
  perform krab_private.validar_data_lancamento(p_data, 'recebimento');

  insert into public.receita (user_id, conta_id, descricao, valor, data_recebimento, categoria)
  values (uid, p_conta_id, btrim(p_descricao), p_valor, p_data, btrim(p_categoria))
  returning * into r;

  perform public.reconciliar_receita(r.id, 'criacao');

  if p_chave is not null then
    insert into public.idempotencia (user_id, chave, receita_id) values (uid, p_chave, r.id);
  end if;

  return r;
end;
$$;

create or replace function public.editar_receita(
  p_id uuid,
  p_descricao text default null,
  p_valor numeric default null,
  p_data date default null,
  p_categoria text default null
)
returns public.receita
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  v_conta uuid;
  r public.receita;
begin
  if uid is null then raise exception 'nao_autenticado'; end if;
  perform krab_private.exigir_aal2();

  select conta_id into v_conta from public.receita where id = p_id and user_id = uid;
  if not found then raise exception 'receita_nao_encontrada'; end if;

  perform 1 from public.conta where id = v_conta for update;           -- conta primeiro
  select * into r from public.receita where id = p_id for update;      -- depois a receita

  if r.deleted_at is not null then raise exception 'estado_invalido'; end if;
  -- alteração Pedro: valida somente uma mudança da data, preservando o recebimento histórico.
  if p_data is not null and p_data is distinct from r.data_recebimento then
    perform krab_private.validar_data_lancamento(p_data, 'recebimento');
  end if;

  update public.receita
     set descricao = coalesce(btrim(p_descricao), descricao),
         valor = coalesce(p_valor, valor),
         data_recebimento = coalesce(p_data, data_recebimento),
         categoria = coalesce(btrim(p_categoria), categoria),
         updated_at = now()
   where id = p_id
   returning * into r;

  perform public.reconciliar_receita(p_id, 'edicao');
  return r;
end;
$$;

create or replace function public.criar_despesa(
  p_conta_id uuid,
  p_descricao text,
  p_valor numeric,
  p_vencimento date,
  p_categoria text,
  p_chave text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  d_id uuid;
begin
  if uid is null then raise exception 'nao_autenticado'; end if;
  perform krab_private.exigir_aal2();

  perform 1 from public.conta
   where id = p_conta_id and user_id = uid and deleted_at is null
   for update;
  if not found then raise exception 'conta_nao_encontrada'; end if;

  if p_chave is not null then
    select despesa_id into d_id from public.idempotencia_despesa
     where user_id = uid and chave = p_chave;
    if found then return public.montar_resultado_despesa(d_id); end if;
  end if;

  -- alteração Pedro: um cadastro novo deve respeitar a janela de vencimento.
  perform krab_private.validar_data_lancamento(p_vencimento, 'vencimento');

  insert into public.despesa (user_id, conta_id, descricao, valor, data_vencimento, categoria)
  values (uid, p_conta_id, btrim(p_descricao), p_valor, p_vencimento, btrim(p_categoria))
  returning id into d_id;

  if p_chave is not null then
    insert into public.idempotencia_despesa (user_id, chave, despesa_id) values (uid, p_chave, d_id);
  end if;

  return public.montar_resultado_despesa(d_id);
end;
$$;

create or replace function public.editar_despesa(
  p_id uuid,
  p_descricao text default null,
  p_valor numeric default null,
  p_vencimento date default null,
  p_categoria text default null,
  p_conta_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  v_conta uuid;
  d public.despesa%rowtype;
begin
  if uid is null then raise exception 'nao_autenticado'; end if;
  perform krab_private.exigir_aal2();

  select conta_id into v_conta from public.despesa where id = p_id and user_id = uid;
  if not found then raise exception 'despesa_nao_encontrada'; end if;

  if p_conta_id is not null and p_conta_id <> v_conta then
    perform 1 from public.conta where id = p_conta_id and user_id = uid and deleted_at is null;
    if not found then raise exception 'conta_nao_encontrada'; end if;
    -- trava as duas contas sempre na mesma ordem (evita deadlock)
    perform 1 from public.conta where id in (v_conta, p_conta_id) order by id for update;
  else
    perform 1 from public.conta where id = v_conta for update;
  end if;

  -- alteração Pedro: edição de despesa não verificava conta excluída; agora a edição exige restaurar a conta antes de prosseguir.
  if exists (select 1 from public.conta where id = v_conta and deleted_at is not null) then
    raise exception 'conta_excluida';
  end if;
  -- alteração Pedro: a conta destino era validada somente antes dos locks; agora é revalidada após o bloqueio para impedir uso de destino excluído.
  -- Revalida o destino depois dos locks, inclusive se houve exclusão concorrente.
  if p_conta_id is not null and p_conta_id <> v_conta then
    perform 1 from public.conta where id = p_conta_id and user_id = uid and deleted_at is null;
    if not found then raise exception 'conta_nao_encontrada'; end if;
  end if;

  select * into d from public.despesa where id = p_id for update;

  if d.conta_id <> v_conta then raise exception 'conflito_concorrencia'; end if;
  if d.deleted_at is not null then raise exception 'estado_invalido'; end if;
  if p_conta_id is not null and p_conta_id <> v_conta and d.status = 'paga' then
    raise exception 'conta_nao_alteravel';
  end if;

  -- alteração Pedro: valida somente uma mudança da data, preservando o vencimento histórico.
  if p_vencimento is not null and p_vencimento is distinct from d.data_vencimento then
    perform krab_private.validar_data_lancamento(p_vencimento, 'vencimento');
  end if;

  update public.despesa
     set descricao = coalesce(btrim(p_descricao), descricao),
         valor = coalesce(p_valor, valor),
         data_vencimento = coalesce(p_vencimento, data_vencimento),
         categoria = coalesce(btrim(p_categoria), categoria),
         conta_id = coalesce(p_conta_id, conta_id),
         valor_pago = case when status = 'paga' then coalesce(p_valor, valor) else null end,
         updated_at = now()
   where id = p_id;

  perform public.reconciliar_despesa(p_id, 'edicao');
  return public.montar_resultado_despesa(p_id);
end;
$$;

create or replace function public.pagar_despesa(p_id uuid, p_data date default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  v_hoje date := (now() at time zone 'America/Sao_Paulo')::date;
  v_conta uuid;
  d public.despesa%rowtype;
begin
  if uid is null then raise exception 'nao_autenticado'; end if;
  perform krab_private.exigir_aal2();

  select conta_id into v_conta from public.despesa where id = p_id and user_id = uid;
  if not found then raise exception 'despesa_nao_encontrada'; end if;

  perform 1 from public.conta where id = v_conta for update;
  -- alteração Pedro: pagamento de despesa não verificava conta excluída; agora a pagamento exige restaurar a conta antes de prosseguir.
  if exists (select 1 from public.conta where id = v_conta and deleted_at is not null) then
    raise exception 'conta_excluida';
  end if;

  select * into d from public.despesa where id = p_id for update;

  if d.conta_id <> v_conta then raise exception 'conflito_concorrencia'; end if;
  if d.deleted_at is not null then raise exception 'estado_invalido'; end if;
  -- alteração Pedro: repetir o pagamento com a mesma data histórica não gera nova baixa.
  if p_data is not null and (d.status <> 'paga' or p_data is distinct from d.data_pagamento) then
    perform krab_private.validar_data_lancamento(p_data, 'pagamento');
  end if;
  if d.status = 'paga' then return public.montar_resultado_despesa(p_id); end if;

  update public.despesa
     set status = 'paga',
         data_pagamento = coalesce(p_data, v_hoje),
         valor_pago = valor,
         updated_at = now()
   where id = p_id;

  perform public.reconciliar_despesa(p_id, 'pagamento');
  return public.montar_resultado_despesa(p_id);
end;
$$;

commit;
