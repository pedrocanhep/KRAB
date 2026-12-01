create or replace function public.gerar_ocorrencias_interno(p_rec uuid, p_hoje date)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.despesa_recorrente%rowtype;
  limite date;
  n int := 0;
  v_data date;
  v_ins int;
  v_total int := 0;
begin
  -- alteração Pedro: a geração lia o modelo sem bloqueá-lo; agora serializa com edição e finalização.
  select * into r from public.despesa_recorrente where id = p_rec for update;
  if not found or r.status <> 'ativa' then return 0; end if;

  -- alteração Pedro: a conta podia ser excluída depois da checagem; o bloqueio dura até a inserção terminar.
  perform 1 from public.conta
   where id = r.conta_id and user_id = r.user_id and deleted_at is null
   for share;
  if not found then return 0; end if;

  limite := least(coalesce(r.data_fim, p_hoje + 60), p_hoje + 60);

  loop
    v_data := case r.frequencia
                when 'diaria' then r.data_inicio + n
                when 'semanal' then r.data_inicio + 7 * n
                else (r.data_inicio + make_interval(months => n))::date
              end;
    exit when v_data > limite;

    insert into public.despesa (user_id, conta_id, descricao, valor, data_vencimento, categoria, recorrencia_id)
    values (r.user_id, r.conta_id, r.descricao, r.valor, v_data, r.categoria, r.id)
    on conflict (recorrencia_id, data_vencimento) where recorrencia_id is not null do nothing;

    get diagnostics v_ins = row_count;
    v_total := v_total + v_ins;
    n := n + 1;
  end loop;

  return v_total;
end;
$$;

create or replace function public.editar_despesa_recorrente(
  p_id uuid,
  p_descricao text default null,
  p_valor numeric default null,
  p_categoria text default null,
  p_conta_id uuid default null,
  p_fim date default null,
  p_limpar_fim boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  v_hoje date := (now() at time zone 'America/Sao_Paulo')::date;
  r public.despesa_recorrente%rowtype;
  v_qtd int;
begin
  if uid is null then raise exception 'nao_autenticado'; end if;

  select * into r from public.despesa_recorrente where id = p_id and user_id = uid for update;
  if not found then raise exception 'recorrencia_nao_encontrada'; end if;
  if r.status <> 'ativa' then raise exception 'estado_invalido'; end if;

  -- alteração Pedro: a edição alterava despesas antes de bloquear as contas; agora mantém a ordem conta → despesa usada no pagamento.
  perform 1
    from public.conta
   where id in (r.conta_id, coalesce(p_conta_id, r.conta_id)) and user_id = uid
   order by id
   for share;
  perform 1 from public.conta
   where id = coalesce(p_conta_id, r.conta_id) and user_id = uid and deleted_at is null;
  if not found then raise exception 'conta_nao_encontrada'; end if;

  update public.despesa_recorrente
     set descricao = coalesce(btrim(p_descricao), descricao),
         valor = coalesce(p_valor, valor),
         categoria = coalesce(btrim(p_categoria), categoria),
         conta_id = coalesce(p_conta_id, conta_id),
         data_fim = case when p_limpar_fim then null
                         when p_fim is not null then p_fim
                         else data_fim end,
         updated_at = now()
   where id = p_id
   returning * into r;

  -- só PENDENTES futuras mudam (pendente não tem efeito no saldo, então não há ledger aqui)
  update public.despesa
     set descricao = r.descricao, valor = r.valor, categoria = r.categoria,
         conta_id = r.conta_id, updated_at = now()
   where recorrencia_id = p_id and status = 'pendente' and deleted_at is null
     and data_vencimento >= v_hoje;

  -- data final encurtada: as pendentes depois dela saem (exclusão lógica)
  if r.data_fim is not null then
    update public.despesa set deleted_at = now(), updated_at = now()
     where recorrencia_id = p_id and status = 'pendente' and deleted_at is null
       and data_vencimento > r.data_fim;
  end if;

  v_qtd := public.gerar_ocorrencias_interno(p_id, v_hoje);
  return jsonb_build_object('recorrencia', to_jsonb(r), 'ocorrencias_geradas', v_qtd);
end;
$$;

create or replace function public.gerar_minhas_ocorrencias()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  v_hoje date := (now() at time zone 'America/Sao_Paulo')::date;
  rec record;
  v_total int := 0;
begin
  if uid is null then raise exception 'nao_autenticado'; end if;

  for rec in
    -- alteração Pedro: o lote não tinha ordem de bloqueio; ordenar por conta e recorrência também no job.
    select id from public.despesa_recorrente where user_id = uid and status = 'ativa'
     order by conta_id, id
  loop
    v_total := v_total + public.gerar_ocorrencias_interno(rec.id, v_hoje);
  end loop;

  return jsonb_build_object('ocorrencias_geradas', v_total);
end;
$$;

create or replace function public.gerar_ocorrencias_todas()
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_hoje date := (now() at time zone 'America/Sao_Paulo')::date;
  rec record;
  v_total int := 0;
begin
  -- alteração Pedro: o job não tinha ordem de bloqueio; usa a mesma ordem da geração manual.
  for rec in select id from public.despesa_recorrente where status = 'ativa' order by conta_id, id
  loop
    v_total := v_total + public.gerar_ocorrencias_interno(rec.id, v_hoje);
  end loop;
  return v_total;
end;
$$;
