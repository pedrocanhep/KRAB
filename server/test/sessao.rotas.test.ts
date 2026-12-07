import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { jwtTeste } from './sessao.fixture.ts'

// alteração Pedro: as rotas só tinham login em memória. O teste cobre o contrato
// da renovação com cookie, bloqueio CSRF, rotação e revogação local.
process.env.NODE_ENV = 'production'
process.env.SUPABASE_URL = 'https://supabase.teste'
process.env.SUPABASE_ANON_KEY = 'somente-teste'
process.env.CORS_ORIGIN = 'https://krab.teste'
const { buildApp } = await import('../src/app.ts')
const app = buildApp()
after(() => app.close())

const origem = 'https://krab.teste'
const cookie = '__Secure-krab-refresh=anterior'
const headers = { origin: origem, cookie }
const uid = '74a9bd78-fcb3-4274-a2f4-27322939be7f'

test('rotaciona cookie HttpOnly somente para AAL2 e no Origin da aplicação', async (t) => {
  let nivel = 'aal2'
  let chamadas = 0
  t.mock.method(globalThis, 'fetch', async (input: URL, init?: RequestInit) => {
    chamadas++
    const url = new URL(input)
    if (url.pathname.endsWith('/logout')) return new Response(null, { status: 204 })
    assert.equal(url.searchParams.get('grant_type'), 'refresh_token')
    assert.equal(JSON.parse(String(init?.body)).refresh_token, 'anterior')
    return Response.json({
      access_token: jwtTeste(uid, nivel),
      refresh_token: 'rotacionado',
      expires_in: 3600,
      user: { id: uid },
    })
  })

  assert.equal(
    (
      await app.inject({
        method: 'POST',
        url: '/auth/sessao',
        headers: { ...headers, origin: 'https://outro.teste' },
      })
    ).statusCode,
    403,
  )
  assert.equal(
    (await app.inject({ method: 'POST', url: '/auth/sessao', headers: { origin: origem } }))
      .statusCode,
    401,
  )
  assert.equal(chamadas, 0)

  const renovada = await app.inject({ method: 'POST', url: '/auth/sessao', headers })
  assert.equal(renovada.statusCode, 200)
  assert.match(
    String(renovada.headers['set-cookie']),
    /^__Secure-krab-refresh=rotacionado; Path=\/api\/auth; HttpOnly; SameSite=Strict; Secure; Max-Age=/,
  )
  assert.equal(renovada.json().refresh_token, undefined)
  assert.equal(renovada.headers['cache-control'], 'no-store')

  nivel = 'aal1'
  const incompleta = await app.inject({ method: 'POST', url: '/auth/sessao', headers })
  assert.equal(incompleta.statusCode, 401)
  assert.match(String(incompleta.headers['set-cookie']), /Max-Age=0/)
})

test('logout revoga a sessão, mas preserva o cookie rotacionado se o provedor falhar', async (t) => {
  let indisponivel = true
  t.mock.method(globalThis, 'fetch', async (input: URL) => {
    const url = new URL(input)
    if (url.pathname.endsWith('/logout')) {
      assert.equal(url.searchParams.get('scope'), 'local')
      return indisponivel
        ? Response.json({ msg: 'indisponível' }, { status: 500 })
        : new Response(null, { status: 204 })
    }
    return Response.json({
      access_token: jwtTeste(uid),
      refresh_token: 'rotacionado',
      expires_in: 3600,
      user: { id: uid },
    })
  })
  const falha = await app.inject({ method: 'POST', url: '/auth/sair', headers })
  assert.equal(falha.statusCode, 503)
  assert.match(String(falha.headers['set-cookie']), /krab-refresh=rotacionado/)
  indisponivel = false
  const saiu = await app.inject({ method: 'POST', url: '/auth/sair', headers })
  assert.equal(saiu.statusCode, 204)
  assert.match(String(saiu.headers['set-cookie']), /Max-Age=0/)
})
