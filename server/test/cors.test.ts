import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { jwtTeste } from './sessao.fixture.ts'

const origem = 'https://krab.example.invalid'
process.env.CORS_ORIGIN = origem
process.env.SUPABASE_URL = 'https://supabase.example.invalid'
process.env.SUPABASE_ANON_KEY = 'somente-teste'

const { buildApp } = await import('../src/app.ts')
const app = buildApp()
after(() => app.close())

const id = 'af1b1a61-bb65-4d68-ada7-902e51d12e0f'
const rotas = [
  ['GET', '/perfil', 'authorization'],
  ['HEAD', '/perfil', 'authorization'],
  ['POST', '/auth/login', 'content-type'],
  ['POST', '/receitas', 'authorization,content-type,idempotency-key'],
  ['POST', '/despesas', 'authorization,content-type,idempotency-key'],
  ['PUT', '/perfil', 'authorization,content-type'],
  ['PATCH', `/contas/${id}`, 'authorization,content-type'],
  ['DELETE', `/contas/${id}`, 'authorization'],
] as const

function preflight(url: string, method: string, headers: string, origin = origem) {
  return app.inject({
    method: 'OPTIONS',
    url,
    headers: {
      origin,
      'access-control-request-method': method,
      'access-control-request-headers': headers,
    },
  })
}

function listarCabecalho(valor: string | string[] | number | undefined) {
  assert.ok(typeof valor === 'string', 'O cabeçalho CORS deve estar presente.')
  return valor.split(',').map((item) => item.trim())
}

// alteração Pedro: cobre o preflight dos métodos ativos com os cabeçalhos enviados pelo frontend.
for (const [method, url, headers] of rotas) {
  test(`OPTIONS ${url} autoriza ${method} para a origem configurada`, async () => {
    const resposta = await preflight(url, method, headers)

    assert.equal(resposta.statusCode, 204)
    assert.equal(resposta.body, '')
    assert.equal(resposta.headers['access-control-allow-origin'], origem)
    assert.deepEqual(listarCabecalho(resposta.headers['access-control-allow-methods']).sort(), [
      'DELETE',
      'GET',
      'HEAD',
      'PATCH',
      'POST',
      'PUT',
    ])
    assert.deepEqual(
      listarCabecalho(resposta.headers['access-control-allow-headers'])
        .map((item) => item.toLowerCase())
        .sort(),
      ['authorization', 'content-type', 'idempotency-key'],
    )
  })
}

test('preflight de outra origem não recebe permissão para essa origem', async () => {
  const resposta = await preflight(
    '/perfil',
    'PUT',
    'authorization,content-type',
    'https://outra-origem.example.invalid',
  )

  assert.equal(resposta.headers['access-control-allow-origin'], origem)
})

test('preflight não dispensa autenticação nem AAL2 no PUT /perfil', async (t) => {
  const consultarAuth = t.mock.method(globalThis, 'fetch', async (input: URL | string) => {
    assert.equal(new URL(input).pathname, '/auth/v1/user')
    return Response.json({ id })
  })
  const salvar = (headers: Record<string, string>) =>
    app.inject({
      method: 'PUT',
      url: '/perfil',
      headers: { origin: origem, ...headers },
      payload: { nome: 'Nome de teste' },
    })

  const semSessao = await salvar({})
  assert.equal(semSessao.statusCode, 401)
  assert.equal(semSessao.headers['access-control-allow-origin'], origem)
  const aal1 = await salvar({ authorization: `Bearer ${jwtTeste(id, 'aal1')}` })
  assert.equal(aal1.statusCode, 403)
  assert.equal(aal1.json().erro, 'aal2_necessario')
  assert.equal(consultarAuth.mock.callCount(), 1)
})
