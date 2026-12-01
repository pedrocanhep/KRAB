import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { jwtTeste } from './sessao.fixture.ts'

// alteração Pedro: o fluxo de senha não tinha segundo fator; o teste cobre o contrato nativo com o Auth simulado.
process.env.SUPABASE_URL = 'http://supabase.teste'
process.env.SUPABASE_ANON_KEY = 'somente-teste'
const { buildApp } = await import('../src/app.ts')
const app = buildApp()
after(() => app.close())

test('AAL1 cadastra TOTP, corrige código e só acessa finanças com AAL2', async (t) => {
  const usuario = '0a4bb3af-c081-4765-93a9-a5d6e009fddd'
  const fator = '341cc52d-8560-4600-8f22-698321b12999'
  const aal1 = jwtTeste(usuario, 'aal1')
  const aal2 = jwtTeste(usuario)
  const bearer = (token: string) => ({ authorization: `Bearer ${token}` })
  let status: 'unverified' | 'verified' | undefined
  let consultas = 0
  let renovacoes = 0

  t.mock.method(globalThis, 'fetch', async (input: URL | string, init?: RequestInit) => {
    const { pathname } = new URL(input)
    const autorizacao = new Headers(init?.headers).get('authorization')
    if (pathname === '/auth/v1/user') {
      if (![bearer(aal1).authorization, bearer(aal2).authorization].includes(autorizacao ?? '')) {
        return Response.json({ error_code: 'bad_jwt' }, { status: 401 })
      }
      return Response.json({
        id: usuario,
        factors: status ? [{ id: fator, factor_type: 'totp', status }] : [],
      })
    }
    if (pathname === '/auth/v1/factors') {
      assert.equal(autorizacao, bearer(aal1).authorization)
      assert.equal(JSON.parse(String(init?.body)).factor_type, 'totp')
      renovacoes++
      status = 'unverified'
      return Response.json({
        id: fator,
        type: 'totp',
        totp: { qr_code: '<svg/>', secret: 'somente-teste' },
      })
    }
    if (pathname === `/auth/v1/factors/${fator}/challenge`) {
      assert.equal(autorizacao, bearer(aal1).authorization)
      return Response.json({ id: 'desafio', type: 'totp' })
    }
    if (pathname === `/auth/v1/factors/${fator}/verify`) {
      assert.equal(autorizacao, bearer(aal1).authorization)
      const corpo = JSON.parse(String(init?.body))
      assert.equal(corpo.challenge_id, 'desafio')
      if (corpo.code !== '012345') {
        return Response.json({ error_code: 'mfa_verification_failed' }, { status: 422 })
      }
      status = 'verified'
      return Response.json({ access_token: aal2, expires_in: 3600, refresh_token: 'somente-teste' })
    }
    if (pathname === '/rest/v1/rpc/dashboard') {
      assert.equal(autorizacao, bearer(aal2).authorization)
      consultas++
      return Response.json({ saldo_total: 20 })
    }
    assert.fail(`Caminho inesperado: ${pathname}`)
  })

  const post = (rota: string, token: string, payload?: object) =>
    app.inject({
      method: 'POST',
      url: `/auth/totp/${rota}`,
      headers: bearer(token),
      ...(payload ? { payload } : {}),
    })

  for (const url of ['/dashboard', '/extrato', '/contas', '/perfil']) {
    assert.equal((await app.inject({ url, headers: bearer(aal1) })).statusCode, 403)
  }
  assert.equal(
    (await app.inject({ method: 'POST', url: '/receitas', headers: bearer(aal1) })).statusCode,
    403,
  )
  assert.equal(consultas, 0)
  assert.equal((await post('preparar', jwtTeste(usuario, 'aal1', -1))).statusCode, 401)
  assert.equal((await post('preparar', jwtTeste(usuario, 'aal1', 121))).statusCode, 401)
  const preparo = await post('preparar', aal1)
  assert.equal(preparo.statusCode, 200)
  assert.deepEqual(preparo.json().fatores, [{ id: fator }])
  assert.match(preparo.json().qr_code, /^data:image\/svg\+xml/)
  assert.equal(preparo.json().secret, 'somente-teste')
  assert.equal(preparo.headers['cache-control'], 'no-store')
  assert.equal((await post('verificar', aal1, { fator_id: fator, codigo: '123' })).statusCode, 422)
  assert.equal(
    (await post('verificar', aal1, { fator_id: fator, codigo: '000000' })).statusCode,
    422,
  )
  const resposta = await post('verificar', aal1, { fator_id: fator, codigo: '012345' })
  assert.equal(resposta.statusCode, 200)
  assert.equal(resposta.json().access_token, aal2)
  assert.equal(resposta.json().refresh_token, undefined)
  assert.equal((await app.inject({ url: '/dashboard', headers: bearer(aal2) })).statusCode, 200)
  const preparoExistente = await post('preparar', aal1)
  assert.deepEqual(preparoExistente.json(), { fatores: [{ id: fator }] })
  assert.equal(renovacoes, 1)
  assert.equal((await app.inject('/despesas-recorrentes')).statusCode, 404)
  assert.equal((await app.inject('/movimentacoes')).statusCode, 404)
})
