import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { jwtTeste } from './sessao.fixture.ts'

// alteração Pedro: não havia cobertura de homologação das rotas ativas; usa Fastify real com Auth e PostgREST simulados.
process.env.SUPABASE_URL = 'http://supabase.teste'
process.env.SUPABASE_ANON_KEY = 'somente-teste'
process.env.CORS_ORIGIN = 'http://localhost:5173'
process.env.TRUST_PROXY = 'false'

const { buildApp } = await import('../src/app.ts')
const app = buildApp()
after(() => app.close())

const conta = 'af1b1a61-bb65-4d68-ada7-902e51d12e0f'
const sessao = { authorization: `Bearer ${jwtTeste(conta)}` }

test('perfil e dashboard exigem identidade válida e aplicam o contrato de conta', async (t) => {
  let contaVisivel = false
  t.mock.method(globalThis, 'fetch', async (input: URL | string, init?: RequestInit) => {
    const url = new URL(input)
    const token = new Headers(init?.headers).get('authorization')
    if (url.pathname === '/auth/v1/user') {
      return token === sessao.authorization
        ? Response.json({ id: conta, email: 'autenticado@example.invalid' })
        : Response.json({ message: 'Sessão expirada' }, { status: 401 })
    }
    assert.equal(token, sessao.authorization)
    if (url.pathname === '/rest/v1/perfil') return Response.json(null)
    if (url.pathname === '/rest/v1/conta') {
      assert.equal(url.searchParams.get('id'), `eq.${conta}`)
      return Response.json(contaVisivel ? [{ id: conta }] : [])
    }
    if (url.pathname === '/rest/v1/rpc/dashboard') {
      assert.deepEqual(JSON.parse(String(init?.body)), { p_conta_id: conta })
      return Response.json({ saldo_total: 125 })
    }
    assert.fail(`Rota inesperada: ${url.pathname}`)
  })
  assert.equal((await app.inject('/perfil')).statusCode, 401)
  assert.equal(
    (await app.inject({ url: '/perfil', headers: { authorization: 'Bearer expirado' } }))
      .statusCode,
    401,
  )
  const perfil = await app.inject({ url: '/perfil', headers: sessao })
  assert.equal(perfil.statusCode, 200)
  assert.deepEqual(perfil.json(), { nome: null, email: 'autenticado@example.invalid' })
  assert.equal(perfil.headers['cache-control'], 'no-store')
  assert.equal(
    (await app.inject({ url: '/dashboard?conta_id=invalida', headers: sessao })).statusCode,
    422,
  )
  const url = `/dashboard?conta_id=${conta}`
  assert.equal((await app.inject({ url, headers: sessao })).statusCode, 404)
  contaVisivel = true
  const painel = await app.inject({ url, headers: sessao })
  assert.equal(painel.statusCode, 200)
  assert.deepEqual(painel.json(), { saldo_total: 125 })
})

test('limite de login, CORS, rotas desativadas e ausência de arquivos estáticos na API', async (t) => {
  const fetchFalso = t.mock.method(globalThis, 'fetch', async () =>
    Response.json({ error_code: 'invalid_credentials', msg: 'Inválido' }, { status: 400 }),
  )

  for (const origin of ['http://localhost:5173', 'https://outro.example.invalid']) {
    const resposta = await app.inject({
      method: 'OPTIONS',
      url: '/perfil',
      headers: {
        origin,
        'access-control-request-method': 'GET',
        'access-control-request-headers': 'authorization',
      },
    })
    assert.equal(resposta.headers['access-control-allow-origin'], 'http://localhost:5173')
  }

  for (const url of [
    '/auth/google',
    '/.env',
    '/.git/config',
    '/server/src/config.ts',
    '/supabase/',
  ]) {
    assert.equal((await app.inject(url)).statusCode, 404)
  }
  // alteração Pedro: recuperação está pública e valida o payload. Alteração autenticada continua fora do escopo.
  for (const rota of ['esqueci-senha', 'redefinir-senha']) {
    assert.equal((await app.inject({ method: 'POST', url: `/auth/${rota}` })).statusCode, 422)
  }
  assert.equal((await app.inject({ method: 'POST', url: '/auth/alterar-senha' })).statusCode, 404)

  for (let i = 0; i <= 10; i++) {
    const resposta = await app.inject({
      method: 'POST',
      url: '/auth/login',
      remoteAddress: '192.0.2.1',
      payload: { email: 'teste@example.invalid', password: 'senha-incorreta' },
    })
    assert.equal(resposta.statusCode, i < 10 ? 401 : 429)
  }
  assert.equal(fetchFalso.mock.callCount(), 10)
})

test('PUT /perfil devolve o nome confirmado e o e-mail autenticado', async (t) => {
  // alteração Pedro: GET sem linha já era testado; agora cobre a resposta do upsert e a indisponibilidade da RPC.
  let indisponivel = false
  t.mock.method(globalThis, 'fetch', async (input: URL | string, init?: RequestInit) => {
    const url = new URL(input)
    if (url.pathname === '/auth/v1/user') {
      return Response.json({ id: conta, email: 'autenticado@example.invalid' })
    }
    assert.equal(url.pathname, '/rest/v1/rpc/salvar_perfil')
    assert.equal(init?.method, 'POST')
    assert.deepEqual(JSON.parse(String(init?.body)), { p_nome: 'Nome do titular' })
    assert.match(new Headers(init?.headers).get('accept') ?? '', /pgrst.object/)
    return indisponivel
      ? Response.json({ code: 'PGRST202', message: 'RPC ausente no cache' }, { status: 404 })
      : Response.json({ nome: 'Nome do titular' })
  })
  const payload = { nome: ' Nome do titular ' }
  const salvar = () => app.inject({ method: 'PUT', url: '/perfil', headers: sessao, payload })
  const resposta = await salvar()
  assert.equal(resposta.statusCode, 200)
  assert.deepEqual(resposta.json(), {
    nome: 'Nome do titular',
    email: 'autenticado@example.invalid',
  })
  indisponivel = true
  assert.equal((await salvar()).statusCode, 503)
})
