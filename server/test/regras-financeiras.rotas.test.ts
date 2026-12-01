import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { jwtTeste } from './sessao.fixture.ts'

process.env.SUPABASE_URL = 'http://supabase.teste'
process.env.SUPABASE_ANON_KEY = 'chave-anon-de-teste'
const { buildApp } = await import('../src/app.ts')
const app = buildApp()
const fetchOriginal = globalThis.fetch
const id = '3f2b8c1e-5d4a-4b7e-9c1a-2f6d8e0a1b3c'
const headers = { authorization: `Bearer ${jwtTeste(id)}` }
const historica = '2020-01-10'
let erroRpc = ''
let chamadasRpc = 0
let corpoRpc: Record<string, unknown> = {}

// alteração Pedro: não havia simulação HTTP dedicada às novas regras financeiras; agora as RPCs são simuladas sem acessar o Supabase real.
// Verifica o contrato HTTP e tradução de erros; não simula a contabilidade SQL.
globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
  if (String(url).includes('/auth/v1/user')) {
    return Response.json({ id, aud: 'authenticated', email: 'teste@krab.invalid' })
  }
  if (String(url).includes('/rest/v1/rpc/')) {
    chamadasRpc++
    corpoRpc = JSON.parse(String(init?.body))
    return erroRpc
      ? Response.json({ message: erroRpc, code: 'P0001' }, { status: 400 })
      : Response.json({ id })
  }
  if (String(url).includes('/rest/v1/receita?'))
    return Response.json({ data_recebimento: historica })
  if (String(url).includes('/rest/v1/despesa?')) {
    return Response.json({ data_vencimento: historica, status: 'paga', data_pagamento: historica })
  }
  throw new Error('Chamada inesperada no teste')
}) as typeof fetch

after(async () => {
  globalThis.fetch = fetchOriginal
  await app.close()
})

// alteração Pedro: todos os fluxos aplicam os limites inclusivos no HTTP antes de chamar a RPC.
test('cadastro, edição e pagamento validam datas no calendário local', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-09-01T01:00:00Z') })
  const antes = chamadasRpc
  const cadastro = { conta_id: id, descricao: 'Teste', valor: '10.00', categoria: 'Teste' }
  for (const [method, url, campo, base, maxima, acima] of [
    ['POST', '/receitas', 'data_recebimento', cadastro, '2026-08-31', '2026-09-01'],
    ['PATCH', `/receitas/${id}`, 'data_recebimento', {}, '2026-08-31', '2026-09-01'],
    ['POST', '/despesas', 'data_vencimento', cadastro, '2036-08-31', '2036-09-01'],
    ['PATCH', `/despesas/${id}`, 'data_vencimento', {}, '2036-08-31', '2036-09-01'],
    ['POST', `/despesas/${id}/pagamento`, 'data_pagamento', {}, '2026-08-31', '2026-09-01'],
  ] as const) {
    const enviar = (data: string) =>
      app.inject({ method, url, headers, payload: { ...base, [campo]: data } })
    const chamadasAntes = chamadasRpc
    for (const invalida of ['2026-02-27', acima, '2026-02-31']) {
      const resposta = await enviar(invalida)
      assert.equal(resposta.statusCode, 422)
      assert.equal(resposta.json().detalhes[0].campo, campo)
      assert.match(
        resposta.body,
        invalida === '2026-02-31' ? /Data inexistente/ : /entre 28\/02\/2026/,
      )
    }
    assert.equal(chamadasRpc, chamadasAntes)
    for (const data of ['2026-02-28', maxima]) {
      const resposta = await enviar(data)
      assert.equal(resposta.statusCode, url === '/receitas' || url === '/despesas' ? 201 : 200)
    }
  }
  assert.equal(chamadasRpc, antes + 10)
})

// alteração Pedro: permite omitir ou repetir datas históricas sem regravá-las.
test('edições de histórico e repetição de pagamento continuam válidas', async () => {
  for (const [url, campo, parametro] of [
    [`/receitas/${id}`, 'data_recebimento', 'p_data'],
    [`/despesas/${id}`, 'data_vencimento', 'p_vencimento'],
  ]) {
    for (const data of [undefined, historica]) {
      const resposta = await app.inject({
        method: 'PATCH',
        url,
        headers,
        payload: { descricao: 'Corrigida', ...(data ? { [campo!]: data } : {}) },
      })
      assert.equal(resposta.statusCode, 200)
      assert.equal(Object.hasOwn(corpoRpc, parametro!), false)
    }
  }
  const resposta = await app.inject({
    method: 'POST',
    url: `/despesas/${id}/pagamento`,
    headers,
    payload: { data_pagamento: historica },
  })
  assert.equal(resposta.statusCode, 200)
  assert.equal(corpoRpc.p_data, historica)
})

// alteração Pedro: a rejeição da RPC continua retornando 422 com o intervalo atual.
test('erro de negócio da RPC de receita também retorna 422 compreensível', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-09-01T01:00:00Z') })
  erroRpc = 'data_recebimento_invalida'
  const resposta = await app.inject({
    method: 'PATCH',
    url: `/receitas/${id}`,
    headers,
    payload: { valor: '10.00' },
  })
  assert.equal(resposta.statusCode, 422)
  assert.deepEqual(resposta.json(), {
    erro: erroRpc,
    mensagem: 'A data de recebimento deve estar entre 28/02/2026 e 31/08/2026.',
  })
})

// alteração Pedro: os novos bloqueios de conta não tinham cobertura de contrato; agora os erros retornados pela RPC são verificados como HTTP 409.
test('bloqueios de exclusão e conta excluída retornam 409 com orientação', async () => {
  for (const erro of ['conta_com_saldo', 'conta_com_pendencias']) {
    erroRpc = erro
    const resposta = await app.inject({ method: 'DELETE', url: `/contas/${id}`, headers })
    assert.equal(resposta.statusCode, 409)
    assert.equal(resposta.json().erro, erro)
  }
  erroRpc = 'conta_excluida'
  for (const [method, url, payload] of [
    ['PATCH', `/receitas/${id}`, { valor: '11.00' }],
    ['POST', `/receitas/${id}/restauracao`, {}],
    ['PATCH', `/despesas/${id}`, { descricao: 'Outra' }],
    ['POST', `/despesas/${id}/pagamento`, {}],
    ['POST', `/despesas/${id}/restauracao`, {}],
  ] as const) {
    const resposta = await app.inject({ method, url, headers, payload })
    assert.equal(resposta.statusCode, 409)
    assert.deepEqual(resposta.json(), {
      erro: erroRpc,
      mensagem: 'Restaure a conta antes de realizar operações financeiras.',
    })
  }
})
