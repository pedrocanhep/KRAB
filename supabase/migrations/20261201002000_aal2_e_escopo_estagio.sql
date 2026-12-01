begin;

-- alteração Pedro: as políticas de leitura exigiam só titularidade; AAL2 agora é uma condição restritiva em todas as tabelas KRAB.
create policy exigir_aal2 on public.conta
  as restrictive for all to authenticated
  using ((select auth.jwt()->>'aal') = 'aal2')
  with check ((select auth.jwt()->>'aal') = 'aal2');

create policy exigir_aal2 on public.despesa
  as restrictive for all to authenticated
  using ((select auth.jwt()->>'aal') = 'aal2')
  with check ((select auth.jwt()->>'aal') = 'aal2');

create policy exigir_aal2 on public.receita
  as restrictive for all to authenticated
  using ((select auth.jwt()->>'aal') = 'aal2')
  with check ((select auth.jwt()->>'aal') = 'aal2');

create policy exigir_aal2 on public.movimentacao_conta
  as restrictive for all to authenticated
  using ((select auth.jwt()->>'aal') = 'aal2')
  with check ((select auth.jwt()->>'aal') = 'aal2');

create policy exigir_aal2 on public.idempotencia
  as restrictive for all to authenticated
  using ((select auth.jwt()->>'aal') = 'aal2')
  with check ((select auth.jwt()->>'aal') = 'aal2');

create policy exigir_aal2 on public.despesa_recorrente
  as restrictive for all to authenticated
  using ((select auth.jwt()->>'aal') = 'aal2')
  with check ((select auth.jwt()->>'aal') = 'aal2');

create policy exigir_aal2 on public.perfil
  as restrictive for all to authenticated
  using ((select auth.jwt()->>'aal') = 'aal2')
  with check ((select auth.jwt()->>'aal') = 'aal2');

create policy exigir_aal2 on public.idempotencia_despesa
  as restrictive for all to authenticated
  using ((select auth.jwt()->>'aal') = 'aal2')
  with check ((select auth.jwt()->>'aal') = 'aal2');

create schema if not exists krab_private;
revoke all on schema krab_private from public, anon, authenticated;
grant usage on schema krab_private to authenticated;

create function krab_private.exigir_aal2()
returns void
language plpgsql
stable
security invoker
set search_path = ''
as $$
begin
  if coalesce(auth.jwt()->>'aal', '') <> 'aal2' or auth.uid() is null then
    raise exception 'aal2_necessario' using errcode = '42501';
  end if;
end;
$$;
revoke all on function krab_private.exigir_aal2() from public, anon, authenticated;
grant execute on function krab_private.exigir_aal2() to authenticated;

-- alteração Pedro: as RPCs de escrita SECURITY DEFINER aceitavam qualquer sessão válida; cada entrada verifica AAL2 antes de tocar os dados.

create or replace function public.criar_conta(
  p_nome text,
  p_tipo text default 'corrente',
  p_saldo_inicial numeric default 0,
  p_cod_banco text default null,
  p_agencia text default null,
  p_num_conta text default null,
  p_digito text default null
)
returns public.conta
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  c public.conta;
begin
  if uid is null then raise exception 'nao_autenticado'; end if;
  perform krab_private.exigir_aal2();

  begin
    insert into public.conta
      (user_id, nome, tipo, saldo_disponivel, cod_banco, agencia, num_conta, digito_verificador)
    values
      (uid, btrim(p_nome), p_tipo, coalesce(p_saldo_inicial, 0),
       nullif(btrim(p_cod_banco), ''), nullif(btrim(p_agencia), ''),
       nullif(btrim(p_num_conta), ''), nullif(btrim(p_digito), ''))
    returning * into c;
  exception when unique_violation then
    raise exception 'nome_ja_existe';
  end;

  if c.saldo_disponivel <> 0 then
    insert into public.movimentacao_conta (user_id, conta_id, origem_tipo, origem_id, valor, motivo)
    values (uid, c.id, 'ajuste', c.id, c.saldo_disponivel, 'saldo_inicial');
  end if;

  return c;
end;
$$;

create or replace function public.editar_conta(
  p_id uuid,
  p_nome text default null,
  p_tipo text default null,
  p_cod_banco text default null,
  p_agencia text default null,
  p_num_conta text default null,
  p_digito text default null
)
returns public.conta
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  c public.conta;
begin
  if uid is null then raise exception 'nao_autenticado'; end if;
  perform krab_private.exigir_aal2();

  select * into c from public.conta where id = p_id and user_id = uid for update;
  if not found then raise exception 'conta_nao_encontrada'; end if;
  if c.deleted_at is not null then raise exception 'estado_invalido'; end if;

  begin
    update public.conta
       set nome = coalesce(btrim(p_nome), nome),
           tipo = coalesce(p_tipo, tipo),
           cod_banco = case when p_cod_banco is null then cod_banco else nullif(btrim(p_cod_banco), '') end,
           agencia = case when p_agencia is null then agencia else nullif(btrim(p_agencia), '') end,
           num_conta = case when p_num_conta is null then num_conta else nullif(btrim(p_num_conta), '') end,
           digito_verificador = case when p_digito is null then digito_verificador else nullif(btrim(p_digito), '') end,
           updated_at = now()
     where id = p_id
     returning * into c;
  exception when unique_violation then
    raise exception 'nome_ja_existe';
  end;

  return c;
end;
$$;

create or replace function public.excluir_conta(p_id uuid)
returns public.conta
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  c public.conta;
begin
  if uid is null then raise exception 'nao_autenticado'; end if;
  perform krab_private.exigir_aal2();

  select * into c from public.conta where id = p_id and user_id = uid for update;
  if not found then raise exception 'conta_nao_encontrada'; end if;
  if c.deleted_at is not null then return c; end if;

  if exists (
    select 1 from public.despesa
     where conta_id = p_id and status = 'pendente' and deleted_at is null
  ) then
    raise exception 'conta_com_pendencias';
  end if;

  -- alteração Pedro: excluir conta exigia apenas ausência de pendências ativas; agora também exige saldo disponível igual a zero.
  if c.saldo_disponivel <> 0 then raise exception 'conta_com_saldo'; end if;

  update public.conta set deleted_at = now(), updated_at = now()
   where id = p_id returning * into c;
  return c;
end;
$$;

create or replace function public.restaurar_conta(p_id uuid)
returns public.conta
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  c public.conta;
begin
  if uid is null then raise exception 'nao_autenticado'; end if;
  perform krab_private.exigir_aal2();

  select * into c from public.conta where id = p_id and user_id = uid for update;
  if not found then raise exception 'conta_nao_encontrada'; end if;
  if c.deleted_at is null then return c; end if;

  begin
    update public.conta set deleted_at = null, updated_at = now()
     where id = p_id returning * into c;
  exception when unique_violation then
    raise exception 'nome_ja_existe';
  end;

  return c;
end;
$$;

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

  -- alteração Pedro: criar receita aceitava data futura e creditava o saldo; agora a RPC rejeita recebimento posterior a hoje em São Paulo.
  if p_data > (now() at time zone 'America/Sao_Paulo')::date then
    raise exception 'data_recebimento_invalida';
  end if;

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
  -- alteração Pedro: editar receita permitia manter ou informar recebimento futuro; agora a data resultante deve ser até hoje em São Paulo.
  if coalesce(p_data, r.data_recebimento) > (now() at time zone 'America/Sao_Paulo')::date then
    raise exception 'data_recebimento_invalida';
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

create or replace function public.excluir_receita(p_id uuid)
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

  perform 1 from public.conta where id = v_conta for update;
  select * into r from public.receita where id = p_id for update;

  if r.deleted_at is not null then return r; end if;                   -- já excluída: nada a fazer

  update public.receita set deleted_at = now(), updated_at = now()
   where id = p_id returning * into r;

  perform public.reconciliar_receita(p_id, 'exclusao');
  return r;
end;
$$;

create or replace function public.restaurar_receita(p_id uuid)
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

  perform 1 from public.conta where id = v_conta for update;
  select * into r from public.receita where id = p_id for update;

  if r.deleted_at is null then return r; end if;                       -- já ativa: nada a fazer

  update public.receita set deleted_at = null, updated_at = now()
   where id = p_id returning * into r;

  perform public.reconciliar_receita(p_id, 'restauracao');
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
  if p_data is not null and p_data > v_hoje then raise exception 'data_pagamento_invalida'; end if;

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
  if d.status = 'paga' then return public.montar_resultado_despesa(p_id); end if;  -- já paga: nada a fazer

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

create or replace function public.excluir_despesa(p_id uuid)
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

  perform 1 from public.conta where id = v_conta for update;
  select * into d from public.despesa where id = p_id for update;

  if d.conta_id <> v_conta then raise exception 'conflito_concorrencia'; end if;
  if d.deleted_at is not null then return public.montar_resultado_despesa(p_id); end if;

  update public.despesa set deleted_at = now(), updated_at = now() where id = p_id;

  perform public.reconciliar_despesa(p_id, 'exclusao');
  return public.montar_resultado_despesa(p_id);
end;
$$;

create or replace function public.restaurar_despesa(p_id uuid)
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

  perform 1 from public.conta where id = v_conta for update;
  -- alteração Pedro: restauração de despesa não verificava conta excluída; agora a restauração exige restaurar a conta antes de prosseguir.
  if exists (select 1 from public.conta where id = v_conta and deleted_at is not null) then
    raise exception 'conta_excluida';
  end if;

  select * into d from public.despesa where id = p_id for update;

  if d.conta_id <> v_conta then raise exception 'conflito_concorrencia'; end if;
  if d.deleted_at is null then return public.montar_resultado_despesa(p_id); end if;

  update public.despesa set deleted_at = null, updated_at = now() where id = p_id;

  perform public.reconciliar_despesa(p_id, 'restauracao');
  return public.montar_resultado_despesa(p_id);
end;
$$;

create or replace function public.salvar_perfil(p_nome text)
returns public.perfil
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  p public.perfil;
begin
  if uid is null then raise exception 'nao_autenticado'; end if;
  perform krab_private.exigir_aal2();

  insert into public.perfil (user_id, nome)
  values (uid, btrim(p_nome))
  on conflict (user_id)
  do update set nome = excluded.nome, updated_at = now()
  returning * into p;

  return p;
end;
$$;

-- alteração Pedro: as RPCs de leitura aceitavam AAL1; agora rejeitam a chamada antes da consulta e preservam RLS.

create or replace function public.dashboard(p_hoje date default null, p_conta_id uuid default null)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
begin
  perform krab_private.exigir_aal2();
  return (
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
      )
  );
end;
$$;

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

create or replace function public.relatorio_categorias(
  p_tipo text,
  p_de date,
  p_ate date,
  p_conta_id uuid default null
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
             and (p_conta_id is null or d.conta_id = p_conta_id)
             and (p_conta_id is not null or c.deleted_at is null)
        ) end
      )
  );
end;
$$;

create or replace function public.resumo_desenvolvimento()
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
begin
  perform krab_private.exigir_aal2();
  return (
    with totais as (
        select
          (select coalesce(sum(r.valor), 0)
             from public.receita r where r.deleted_at is null) as entradas,
          (select coalesce(sum(d.valor), 0)
             from public.despesa d where d.deleted_at is null) as saidas
      )
      select jsonb_build_object(
        'entradas', entradas,
        'saidas', saidas,
        'saldo', entradas - saidas
      ) from totais
  );
end;
$$;

-- alteração Pedro: funções de apoio do financeiro e do cadastro só precisam ser chamadas pelas RPCs titulares ou pelo gatilho.
revoke all on function public.reconciliar_receita(uuid, text) from public, anon, authenticated;
revoke all on function public.reconciliar_despesa(uuid, text) from public, anon, authenticated;
revoke all on function public.montar_resultado_despesa(uuid) from public, anon, authenticated;
revoke all on function public.criar_perfil_do_usuario() from public, anon, authenticated;

-- alteração Pedro: recorrências e a consulta do histórico podiam ser chamadas por clientes; os objetos e dados ficam reservados para o Estágio II.
revoke all on function public.criar_despesa_recorrente(uuid, text, numeric, text, text, date, date) from public, anon, authenticated;
revoke all on function public.editar_despesa_recorrente(uuid, text, numeric, text, uuid, date, boolean) from public, anon, authenticated;
revoke all on function public.finalizar_despesa_recorrente(uuid) from public, anon, authenticated;
revoke all on function public.gerar_minhas_ocorrencias() from public, anon, authenticated;
revoke all on function public.gerar_ocorrencias_interno(uuid, date) from public, anon, authenticated;
revoke all on function public.gerar_ocorrencias_todas() from public, anon, authenticated;
revoke all on table public.despesa_recorrente from public, anon, authenticated;
revoke all on function public.movimentacoes(uuid, date, date, text, int, int) from public, anon, authenticated;

-- alteração Pedro: a revogação do gatilho administrativo existia apenas no ambiente remoto; a migration também a aplica quando a função existe.
do $$
begin
  if to_regprocedure('public.rls_auto_enable()') is not null then
    execute 'revoke all on function public.rls_auto_enable() from public, anon, authenticated';
  end if;
end;
$$;

commit;
