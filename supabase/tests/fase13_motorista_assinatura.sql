-- =====================================================================
-- Testes do perfil Motorista e da assinatura digital (migração 20261128001500).
-- Executar após as migrações e após criar o primeiro usuário (administrador).
-- Transação com ROLLBACK. Resultado esperado: "FASE 13: TODOS OS TESTES PASSARAM".
-- =====================================================================
begin;

do $$
declare
  v_admin uuid;
  v_user uuid;
  v_cat uuid;
  v_prod uuid;
  v_lote uuid;
  v_dep uuid;
  v_cli uuid;
  v_end uuid;
  v_venda uuid;
  v_venda2 uuid;
  v_ent uuid;
  v_ent2 uuid;
  v_mot uuid;
  v_mot2 uuid;
  v_vei uuid;
  v_png text := 'data:image/png;base64,' || repeat('A', 400);
  v_lista jsonb;
begin
  select usuario_id into v_admin from public.usuario_perfis where perfil = 'administrador' limit 1;
  if v_admin is null then raise exception 'Crie o primeiro usuário antes de rodar este teste'; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);

  -- ---------------------------------------------------------- preparação (administrador)
  select id into v_cat from public.categorias where nome = 'Porcelanato';
  insert into public.produtos (sku, descricao, categoria_id, unidade, preco_venda, eh_revestimento, pecas_por_caixa, m2_por_caixa, peso_kg)
  values ('T13-PORC', 'Porcelanato F13', v_cat, 'M2', 80, true, 4, 1.44, 30) returning id into v_prod;
  insert into public.lotes (produto_id, codigo, tonalidade, calibre) values (v_prod, 'F13L', 'A', '1') returning id into v_lote;
  select id into v_dep from public.depositos where padrao;
  perform public.registrar_movimentacao(jsonb_build_object('tipo', 'entrada', 'produto_id', v_prod, 'lote_id', v_lote, 'quantidade', '28.8', 'deposito_destino_id', v_dep));
  insert into public.clientes (tipo_pessoa, nome) values ('PF', 'Cliente F13') returning id into v_cli;
  insert into public.cliente_enderecos (cliente_id, cep, logradouro, numero, bairro, cidade, uf, principal)
  values (v_cli, '01310100', 'Av. Paulista', '1000', 'Bela Vista', 'São Paulo', 'SP', true) returning id into v_end;

  v_venda := public.salvar_venda(jsonb_build_object('cliente_id', v_cli, 'tipo_entrega', 'entrega', 'endereco_entrega_id', v_end),
    jsonb_build_array(jsonb_build_object('produto_id', v_prod, 'quantidade', '7.2', 'preco_unitario', '80', 'lote_id', v_lote, 'deposito_id', v_dep)),
    jsonb_build_array(jsonb_build_object('forma', 'pix', 'valor', '576')));
  perform public.confirmar_venda(v_venda);
  v_venda2 := public.salvar_venda(jsonb_build_object('cliente_id', v_cli, 'tipo_entrega', 'entrega', 'endereco_entrega_id', v_end),
    jsonb_build_array(jsonb_build_object('produto_id', v_prod, 'quantidade', '7.2', 'preco_unitario', '80', 'lote_id', v_lote, 'deposito_id', v_dep)),
    jsonb_build_array(jsonb_build_object('forma', 'pix', 'valor', '576')));
  perform public.confirmar_venda(v_venda2);
  select id into v_ent from public.entregas where venda_id = v_venda;
  select id into v_ent2 from public.entregas where venda_id = v_venda2;
  perform public.concluir_separacao(v_ent, (select jsonb_agg(jsonb_build_object('item_id', id, 'quantidade_separada', quantidade::text)) from public.entrega_itens where entrega_id = v_ent));
  perform public.concluir_separacao(v_ent2, (select jsonb_agg(jsonb_build_object('item_id', id, 'quantidade_separada', quantidade::text)) from public.entrega_itens where entrega_id = v_ent2));

  -- usuário com perfil Motorista, vinculado ao motorista 1
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
  values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'motorista-f13@sheik.invalid', '',
          '{}', '{"nome":"Motorista F13"}', now(), now())
  returning id into v_user;
  insert into public.usuario_perfis (usuario_id, perfil) values (v_user, 'motorista');
  insert into public.motoristas (nome, usuario_id) values ('Motorista F13', v_user) returning id into v_mot;
  insert into public.motoristas (nome) values ('Outro motorista F13') returning id into v_mot2;
  insert into public.veiculos (placa, descricao) values ('FTR3D13', 'Caminhão F13') returning id into v_vei;
  assert exists (select 1 from public.listar_usuarios_motorista() where id = v_user), 'MOT-0: usuário motorista listado para vínculo';

  perform public.agendar_entrega(jsonb_build_object('entrega_id', v_ent, 'data_agendada', current_date::text, 'motorista_id', v_mot, 'veiculo_id', v_vei));
  perform public.agendar_entrega(jsonb_build_object('entrega_id', v_ent2, 'data_agendada', current_date::text, 'motorista_id', v_mot2, 'veiculo_id', v_vei));
  perform public.iniciar_rota(array[v_ent2]);

  -- ---------------------------------------------------------- como MOTORISTA
  perform set_config('request.jwt.claims', json_build_object('sub', v_user, 'role', 'authenticated')::text, true);
  set local role authenticated;

  v_lista := public.minhas_entregas();
  assert jsonb_array_length(v_lista) = 1 and (v_lista -> 0 ->> 'id')::uuid = v_ent, 'MOT-1: vê somente a própria entrega';
  assert v_lista -> 0 ->> 'cliente_nome' = 'Cliente F13' and jsonb_array_length(v_lista -> 0 -> 'itens') = 1, 'MOT-2: dados de cliente e itens';
  assert (select count(*) from public.clientes) = 0, 'MOT-3: NÃO lê cadastro de clientes';
  assert (select count(*) from public.vendas) = 0, 'MOT-4: NÃO lê vendas';
  assert (select count(*) from public.entregas) = 0, 'MOT-5: NÃO lê a tabela de entregas diretamente';

  begin
    perform public.entrega_motorista(v_ent2);
    raise exception 'MOT-6 FALHOU: abriu entrega de outro motorista';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.agendar_entrega(jsonb_build_object('entrega_id', v_ent, 'data_agendada', current_date::text));
    raise exception 'MOT-7 FALHOU: motorista reagendou';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.registrar_devolucao_entrega(v_ent2, 'teste', false);
    raise exception 'MOT-8 FALHOU: ocorrência em entrega de outro motorista';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.confirmar_entrega(jsonb_build_object('entrega_id', v_ent2, 'recebedor_nome', 'Fulano', 'assinatura', v_png));
    raise exception 'MOT-9 FALHOU: confirmou entrega de outro motorista';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.iniciar_rota(array[v_ent, v_ent2]);
    raise exception 'MOT-10 FALHOU: iniciou rota com entrega de outro motorista';
  exception when insufficient_privilege then null;
  end;

  assert public.iniciar_rota(array[v_ent]) = 1, 'MOT-11: inicia a rota da própria entrega';

  begin
    perform public.confirmar_entrega(jsonb_build_object('entrega_id', v_ent, 'recebedor_nome', 'Maria Recebedora'));
    raise exception 'MOT-12 FALHOU: confirmou sem assinatura';
  exception when sqlstate '22023' then null;
  end;
  begin
    perform public.confirmar_entrega(jsonb_build_object('entrega_id', v_ent, 'recebedor_nome', 'Maria Recebedora', 'assinatura', 'data:image/svg+xml;base64,AAAA'));
    raise exception 'MOT-13 FALHOU: aceitou assinatura que não é PNG';
  exception when sqlstate '22023' then null;
  end;

  perform public.confirmar_entrega(jsonb_build_object('entrega_id', v_ent, 'recebedor_nome', 'Maria Recebedora', 'recebedor_documento', '123',
    'assinatura', v_png, 'latitude', '-23.561400', 'longitude', '-46.655900'));
  assert public.minhas_entregas() -> 0 ->> 'status' = 'entregue', 'MOT-14: entrega concluída';
  assert (select count(*) from public.entrega_assinaturas where entrega_id = v_ent) = 1, 'MOT-15: motorista lê a assinatura da própria entrega';
  assert (select imagem_sha256 from public.entrega_assinaturas where entrega_id = v_ent) = encode(sha256(convert_to(v_png, 'UTF8')), 'hex'),
    'MOT-16: hash SHA-256 da imagem';

  begin
    update public.entrega_assinaturas set recebedor_nome = 'Outro' where entrega_id = v_ent;
    raise exception 'MOT-17 FALHOU: alterou assinatura';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.entrega_assinaturas (entrega_id, imagem, imagem_sha256, recebedor_nome) values (v_ent2, v_png, 'x', 'Falso');
    raise exception 'MOT-18 FALHOU: gravou assinatura fora do fluxo';
  exception when insufficient_privilege then null;
  end;

  -- ---------------------------------------------------------- de volta como ADMINISTRADOR
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);

  assert (select status from public.entregas where id = v_ent) = 'entregue'
     and (select recebedor_nome from public.entregas where id = v_ent) = 'Maria Recebedora', 'ADM-1: entrega registrada';
  assert (select latitude from public.entrega_assinaturas where entrega_id = v_ent) = -23.5614, 'ADM-2: localização gravada';
  begin
    update public.entrega_assinaturas set recebedor_nome = 'Outro' where entrega_id = v_ent;
    raise exception 'ADM-3 FALHOU: assinatura alterada';
  exception when sqlstate 'P0001' then null;
  end;

  -- escritório pode confirmar sem assinatura digital (ex.: canhoto em papel anexado)
  perform public.confirmar_entrega(jsonb_build_object('entrega_id', v_ent2, 'recebedor_nome', 'João'));
  assert (select status from public.entregas where id = v_ent2) = 'entregue', 'ADM-4: confirmação pelo escritório';
  assert not exists (select 1 from public.entrega_assinaturas where entrega_id = v_ent2), 'ADM-5: sem assinatura quando não coletada';

  -- motorista desvinculado perde o acesso
  update public.motoristas set usuario_id = null where id = v_mot;
  perform set_config('request.jwt.claims', json_build_object('sub', v_user, 'role', 'authenticated')::text, true);
  set local role authenticated;
  assert public.minhas_entregas() is null, 'MOT-19: sem vínculo não vê entregas';
  reset role;

  raise notice 'FASE 13: TODOS OS TESTES PASSARAM';
end $$;

rollback;
