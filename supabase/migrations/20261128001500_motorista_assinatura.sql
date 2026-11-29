-- =====================================================================
-- SHEIK DOS PISOS ERP — Perfil Motorista e assinatura digital do cliente
--
--  * Novo perfil "motorista" e módulo "entregas_motorista" (Minhas Entregas).
--  * Cada motorista do cadastro pode ser vinculado a um usuário do sistema.
--  * O motorista vê SOMENTE as entregas atribuídas a ele, inicia a rota,
--    confirma a entrega com a assinatura do cliente na tela do tablet/celular
--    ou registra que não conseguiu entregar (mercadoria volta ao estoque).
--  * Assinatura: PNG gravado em entrega_assinaturas (imutável), com data/hora
--    do servidor, nome/documento de quem recebeu, localização opcional e
--    hash SHA-256 da imagem para conferência de integridade.
--  * O motorista não recebe leitura de clientes/vendas/produtos: os dados de
--    que precisa chegam pelas funções minhas_entregas() / entrega_motorista().
-- =====================================================================

-- ---------------------------------------------------------------------
-- Perfil, módulo e permissões
-- ---------------------------------------------------------------------
insert into public.modulos (codigo, nome, ordem) values ('entregas_motorista', 'Minhas Entregas (Motorista)', 16)
on conflict (codigo) do nothing;

insert into public.perfis (codigo, nome, descricao) values
  ('motorista', 'Motorista', 'Vê apenas as entregas atribuídas a ele, inicia a rota e confirma com a assinatura do cliente.')
on conflict (codigo) do nothing;

insert into public.perfil_permissoes (perfil, modulo, acao) values
  ('motorista', 'entregas_motorista', 'ler'),
  ('motorista', 'entregas_motorista', 'editar')
on conflict do nothing;

-- ---------------------------------------------------------------------
-- Vínculo motorista ↔ usuário
-- ---------------------------------------------------------------------
alter table public.motoristas
  add column usuario_id uuid unique references public.usuarios(id) on delete set null;

-- Motorista (cadastro) do usuário autenticado; null se não houver vínculo ativo
create or replace function public.motorista_do_usuario()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select m.id from public.motoristas m
  join public.usuarios u on u.id = m.usuario_id
  where m.usuario_id = auth.uid() and m.ativo and u.ativo
  limit 1;
$$;

-- Quem pode operar (rota, entrega, ocorrência) uma entrega de determinado motorista
create or replace function public.pode_operar_entrega(p_motorista uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.tem_permissao('entregas', 'editar')
      or (p_motorista is not null
          and public.tem_permissao('entregas_motorista', 'editar')
          and p_motorista = public.motorista_do_usuario());
$$;

revoke execute on function public.motorista_do_usuario() from public, anon;
revoke execute on function public.pode_operar_entrega(uuid) from public, anon;
grant execute on function public.motorista_do_usuario() to authenticated;
grant execute on function public.pode_operar_entrega(uuid) to authenticated;

-- Usuários com perfil Motorista (para vincular no cadastro de motoristas)
create or replace function public.listar_usuarios_motorista()
returns table (id uuid, nome text, ativo boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select distinct u.id, u.nome, u.ativo
  from public.usuarios u
  join public.usuario_perfis up on up.usuario_id = u.id
  where up.perfil = 'motorista' and public.tem_permissao('entregas', 'editar')
  order by u.nome;
$$;
revoke execute on function public.listar_usuarios_motorista() from public, anon;
grant execute on function public.listar_usuarios_motorista() to authenticated;

-- ---------------------------------------------------------------------
-- Assinaturas digitais
-- ---------------------------------------------------------------------
create table public.entrega_assinaturas (
  id uuid primary key default gen_random_uuid(),
  entrega_id uuid not null unique references public.entregas(id) on delete cascade,
  imagem text not null check (imagem like 'data:image/png;base64,%' and length(imagem) between 200 and 700000),
  imagem_sha256 text not null,
  recebedor_nome text not null check (length(trim(recebedor_nome)) >= 2),
  recebedor_documento text,
  assinado_em timestamptz not null default now(),
  latitude numeric(9,6) check (latitude is null or latitude between -90 and 90),
  longitude numeric(9,6) check (longitude is null or longitude between -180 and 180),
  registrado_por uuid references auth.users(id) on delete set null default auth.uid(),
  registrado_por_nome text,
  dispositivo text
);

-- Assinatura não pode ser alterada depois de gravada
create or replace function public.fn_assinatura_imutavel()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'A assinatura registrada não pode ser alterada' using errcode = 'P0001';
end;
$$;
create trigger trg_assinatura_imutavel before update on public.entrega_assinaturas
  for each row execute function public.fn_assinatura_imutavel();

create or replace function public.eh_entrega_do_motorista(p_entrega uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.tem_permissao('entregas_motorista', 'ler') and exists (
    select 1 from public.entregas e
    where e.id = p_entrega and e.motorista_id is not null and e.motorista_id = public.motorista_do_usuario());
$$;
revoke execute on function public.eh_entrega_do_motorista(uuid) from public, anon;
grant execute on function public.eh_entrega_do_motorista(uuid) to authenticated;

alter table public.entrega_assinaturas enable row level security;
create policy entrega_assinaturas_select on public.entrega_assinaturas for select to authenticated
  using (public.pode_ler_logistica() or public.eh_entrega_do_motorista(entrega_id));
-- sem políticas de insert/update/delete: gravação somente por confirmar_entrega()
revoke all on public.entrega_assinaturas from anon;
revoke insert, update, delete, truncate, trigger, references on public.entrega_assinaturas from authenticated;
grant select on public.entrega_assinaturas to authenticated;

create or replace function public._gravar_assinatura(p_entrega uuid, p jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_img text := p ->> 'assinatura';
begin
  if v_img is null or v_img = '' then return; end if;
  if v_img not like 'data:image/png;base64,%' or length(v_img) > 700000 then
    raise exception 'Assinatura inválida' using errcode = '22023';
  end if;
  insert into public.entrega_assinaturas (entrega_id, imagem, imagem_sha256, recebedor_nome, recebedor_documento,
    latitude, longitude, registrado_por_nome, dispositivo)
  values (p_entrega, v_img, encode(sha256(convert_to(v_img, 'UTF8')), 'hex'), trim(p ->> 'recebedor_nome'),
    nullif(trim(p ->> 'recebedor_documento'), ''),
    nullif(p ->> 'latitude', '')::numeric, nullif(p ->> 'longitude', '')::numeric,
    public.nome_usuario_atual(), left(nullif(p ->> 'dispositivo', ''), 200));
end;
$$;
revoke execute on function public._gravar_assinatura(uuid, jsonb) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- Operações: agora também permitidas ao motorista da entrega
-- ---------------------------------------------------------------------
create or replace function public.iniciar_rota(p_entregas uuid[])
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_n int;
begin
  if not public.tem_permissao('entregas', 'editar') then
    if not public.tem_permissao('entregas_motorista', 'editar') or public.motorista_do_usuario() is null
       or exists (select 1 from public.entregas where id = any (p_entregas)
                  and motorista_id is distinct from public.motorista_do_usuario()) then
      raise exception 'Sem permissão' using errcode = '42501';
    end if;
  end if;
  if exists (select 1 from public.entregas where id = any (p_entregas)
             and (status <> 'agendado' or (transportadora_id is null and (motorista_id is null or veiculo_id is null)))) then
    raise exception 'Somente entregas agendadas, com motorista e veículo (ou transportadora), podem sair para rota' using errcode = 'P0001';
  end if;
  update public.entregas set status = 'em_rota', saiu_em = now() where id = any (p_entregas);
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

-- Confirma entrega (ou retirada). Devolução parcial opcional por item.
-- p.assinatura: data URL PNG da assinatura do cliente (obrigatória quando quem confirma é o motorista)
create or replace function public.confirmar_entrega(p jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ent public.entregas%rowtype;
begin
  select * into v_ent from public.entregas where id = (p ->> 'entrega_id')::uuid for update;
  if not found then
    if not public.tem_permissao('entregas', 'editar') then raise exception 'Sem permissão' using errcode = '42501'; end if;
    raise exception 'Entrega não encontrada' using errcode = 'P0002';
  end if;
  if not public.pode_operar_entrega(v_ent.motorista_id) then raise exception 'Sem permissão' using errcode = '42501'; end if;
  if v_ent.status = 'entregue' then return; end if;
  if (v_ent.tipo = 'entrega' and v_ent.status <> 'em_rota') or (v_ent.tipo = 'retirada' and v_ent.status <> 'separado') then
    raise exception 'Entrega % não pode ser confirmada', v_ent.status using errcode = 'P0001';
  end if;
  if nullif(trim(p ->> 'recebedor_nome'), '') is null then
    raise exception 'Informe quem recebeu a mercadoria' using errcode = '22023';
  end if;
  if not public.tem_permissao('entregas', 'editar') and nullif(p ->> 'assinatura', '') is null then
    raise exception 'Colete a assinatura do cliente' using errcode = '22023';
  end if;

  if jsonb_array_length(coalesce(p -> 'devolucoes', '[]'::jsonb)) > 0 then
    if nullif(trim(p ->> 'motivo_devolucao'), '') is null then raise exception 'Informe o motivo da devolução' using errcode = '22023'; end if;
    perform public._devolver_itens(v_ent.id, p -> 'devolucoes', p ->> 'motivo_devolucao');
  end if;

  perform public._gravar_assinatura(v_ent.id, p);

  update public.entregas set status = 'entregue', entregue_em = now(),
    recebedor_nome = trim(p ->> 'recebedor_nome'), recebedor_documento = nullif(trim(p ->> 'recebedor_documento'), ''),
    comprovante_path = coalesce(nullif(p ->> 'comprovante_path', ''), comprovante_path),
    motivo_ocorrencia = nullif(trim(p ->> 'motivo_devolucao'), '')
  where id = v_ent.id;
  perform public._atualizar_venda_entregue(v_ent.venda_id);
end;
$$;

-- Devolução total (cliente ausente, recusa, avaria). O motorista pode registrar nas entregas em rota dele.
create or replace function public.registrar_devolucao_entrega(p_entrega uuid, p_motivo text, p_reentregar boolean default true)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ent public.entregas%rowtype;
  v_itens jsonb;
  v_nova uuid;
begin
  select * into v_ent from public.entregas where id = p_entrega for update;
  if not found or not public.pode_operar_entrega(v_ent.motorista_id) then raise exception 'Sem permissão' using errcode = '42501'; end if;
  if not public.tem_permissao('entregas', 'editar') and v_ent.status <> 'em_rota' then
    raise exception 'O motorista só registra ocorrência em entregas em rota' using errcode = 'P0001';
  end if;
  if nullif(trim(p_motivo), '') is null then raise exception 'Informe o motivo' using errcode = '22023'; end if;
  if v_ent.status not in ('em_rota', 'separado', 'agendado') then
    raise exception 'Entrega % não pode ser devolvida', v_ent.status using errcode = 'P0001';
  end if;

  select jsonb_agg(jsonb_build_object('item_id', id, 'quantidade_devolvida', quantidade_separada - quantidade_devolvida)) into v_itens
  from public.entrega_itens where entrega_id = p_entrega and quantidade_separada > quantidade_devolvida;
  perform public._devolver_itens(p_entrega, coalesce(v_itens, '[]'::jsonb), p_motivo);

  update public.entregas set status = 'devolvido', motivo_ocorrencia = trim(p_motivo) where id = p_entrega;

  if p_reentregar then
    insert into public.entregas (venda_id, entrega_origem_id, tipo, cep, logradouro, numero_endereco, complemento, bairro, cidade, uf,
      referencia, observacoes)
    values (v_ent.venda_id, p_entrega, v_ent.tipo, v_ent.cep, v_ent.logradouro, v_ent.numero_endereco, v_ent.complemento,
      v_ent.bairro, v_ent.cidade, v_ent.uf, v_ent.referencia, 'Reentrega da entrega nº ' || v_ent.numero || ': ' || trim(p_motivo))
    returning id into v_nova;
    insert into public.entrega_itens (entrega_id, venda_item_id, produto_id, lote_id, deposito_id, localizacao_id, quantidade)
    select v_nova, venda_item_id, produto_id, lote_id, deposito_id, localizacao_id, quantidade_devolvida
    from public.entrega_itens where entrega_id = p_entrega and quantidade_devolvida > 0;
  end if;
  return v_nova;
end;
$$;

-- ---------------------------------------------------------------------
-- Leitura para o motorista (somente as entregas dele, dados mínimos)
-- ---------------------------------------------------------------------
create or replace function public._entrega_motorista_json(p_entrega uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', e.id, 'numero', e.numero, 'venda_numero', v.numero, 'tipo', e.tipo, 'status', e.status,
    'cliente_nome', c.nome, 'cliente_telefone', c.telefone, 'cliente_whatsapp', c.whatsapp,
    'cep', e.cep, 'logradouro', e.logradouro, 'numero_endereco', e.numero_endereco, 'complemento', e.complemento,
    'bairro', e.bairro, 'cidade', e.cidade, 'uf', e.uf, 'referencia', e.referencia,
    'data_agendada', e.data_agendada, 'janela', e.janela, 'observacoes', e.observacoes,
    'veiculo_placa', ve.placa, 'veiculo_descricao', ve.descricao,
    'saiu_em', e.saiu_em, 'entregue_em', e.entregue_em, 'recebedor_nome', e.recebedor_nome,
    'motivo_ocorrencia', e.motivo_ocorrencia,
    'assinado_em', a.assinado_em,
    'itens', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', i.id, 'produto_descricao', p.descricao, 'sku', p.sku, 'unidade', p.unidade,
        'eh_revestimento', p.eh_revestimento, 'm2_por_caixa', p.m2_por_caixa,
        'quantidade', i.quantidade, 'quantidade_separada', i.quantidade_separada, 'quantidade_devolvida', i.quantidade_devolvida,
        'lote_codigo', l.codigo, 'tonalidade', l.tonalidade) order by p.descricao)
      from public.entrega_itens i
      join public.produtos p on p.id = i.produto_id
      left join public.lotes l on l.id = i.lote_id
      where i.entrega_id = e.id), '[]'::jsonb)
  )
  from public.entregas e
  join public.vendas v on v.id = e.venda_id
  join public.clientes c on c.id = v.cliente_id
  left join public.veiculos ve on ve.id = e.veiculo_id
  left join public.entrega_assinaturas a on a.entrega_id = e.id
  where e.id = p_entrega;
$$;
revoke execute on function public._entrega_motorista_json(uuid) from public, anon, authenticated;

-- Entregas do motorista: a fazer (agendadas / em rota) e concluídas nos últimos 7 dias
create or replace function public.minhas_entregas()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_mot uuid := public.motorista_do_usuario();
begin
  if not public.tem_permissao('entregas_motorista', 'ler') then raise exception 'Sem permissão' using errcode = '42501'; end if;
  if v_mot is null then return null; end if;  -- usuário ainda não vinculado a um motorista
  return coalesce((
    select jsonb_agg(public._entrega_motorista_json(e.id)
                     order by (e.status in ('agendado', 'em_rota')) desc, e.data_agendada nulls last, e.numero)
    from public.entregas e
    where e.motorista_id = v_mot and e.tipo = 'entrega'
      and (e.status in ('agendado', 'em_rota')
           or (e.status in ('entregue', 'devolvido') and e.updated_at >= now() - interval '7 days'))
  ), '[]'::jsonb);
end;
$$;

create or replace function public.entrega_motorista(p_entrega uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.eh_entrega_do_motorista(p_entrega) then
    raise exception 'Sem permissão' using errcode = '42501';
  end if;
  return public._entrega_motorista_json(p_entrega);
end;
$$;

revoke execute on function public.minhas_entregas() from public, anon;
revoke execute on function public.entrega_motorista(uuid) from public, anon;
grant execute on function public.minhas_entregas() to authenticated;
grant execute on function public.entrega_motorista(uuid) to authenticated;
