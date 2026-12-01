import { after, test } from 'node:test'
import assert from 'node:assert/strict'

// A config lê estas variáveis ao ser importada, então elas vêm ANTES dos imports dinâmicos.
process.env.SUPABASE_URL = 'http://supabase.teste'
process.env.SUPABASE_ANON_KEY = 'chave-anon-de-teste'
process.env.CORS_ORIGIN = 'http://localhost:5173'

// alteração Pedro: o teste estava na suíte do frontend; exercita isoladamente o plugin inativo.
const { senhaRoutes } = await import('../src/routes/senha.ts')
const { default: Fastify } = await import('fastify')
const { ZodError } = await import('zod')
const app = Fastify()
app.register(senhaRoutes)
app.setErrorHandler((error, _req, reply) => {
  if (error instanceof ZodError) return reply.code(422).send()
  return reply.send(error)
})
after(() => app.close())

// Substitui o fetch: nenhuma chamada real ao Supabase.
const chamadas: { url: string; metodo: string; auth: string | null; corpo: unknown }[] = []
function simular(status: number, corpo: unknown) {
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    chamadas.push({
      url: String(url),
      metodo: init?.method ?? 'GET',
      auth: new Headers(init?.headers).get('authorization'),
      corpo: init?.body ? JSON.parse(String(init.body)) : null,
    })
    return new Response(JSON.stringify(corpo), {
      status,
      headers: { 'content-type': 'application/json' },
    })
  }) as typeof fetch
}

let contadorIp = 0
const novoIp = () => `10.1.0.${++contadorIp}`
const post = (url: string, payload: unknown, headers: Record<string, string> = {}, ip = novoIp()) =>
  app.inject({ method: 'POST', url, payload: payload as object, headers, remoteAddress: ip })

test('esqueci-senha: resposta genérica e envio para o e-mail normalizado', async () => {
  chamadas.length = 0
  simular(200, {})
  const r = await post('/auth/esqueci-senha', { email: ' Ana@Exemplo.com ' })
  assert.equal(r.statusCode, 200)
  assert.match(r.json().mensagem, /Se existir/)
  assert.equal(r.headers['cache-control'], 'no-store')
  assert.match(chamadas[0]?.url ?? '', /\/auth\/v1\/recover/)
  const corpo = chamadas[0]?.corpo as { email: string } | undefined
  assert.equal(corpo?.email, 'ana@exemplo.com')
})

test('esqueci-senha: e-mail inexistente (erro 4xx do Supabase) continua com a mesma resposta', async () => {
  simular(400, { error_code: 'user_not_found', msg: 'x', code: 400 })
  const r = await post('/auth/esqueci-senha', { email: 'ninguem@exemplo.com' })
  assert.equal(r.statusCode, 200)
  assert.match(r.json().mensagem, /Se existir/)
})

test('esqueci-senha: e-mail inválido = 422; limite por IP = 429 na 4ª tentativa', async () => {
  simular(200, {})
  assert.equal((await post('/auth/esqueci-senha', { email: 'invalido' })).statusCode, 422)
  const ip = novoIp()
  for (let i = 0; i < 3; i++) {
    assert.equal((await post('/auth/esqueci-senha', { email: 'a@b.com' }, {}, ip)).statusCode, 200)
  }
  assert.equal((await post('/auth/esqueci-senha', { email: 'a@b.com' }, {}, ip)).statusCode, 429)
})

test('redefinir-senha: sem token = 401', async () => {
  const r = await post('/auth/redefinir-senha', {
    password: 'novaSenha123',
    confirmar_senha: 'novaSenha123',
  })
  assert.equal(r.statusCode, 401)
  assert.equal(r.json().erro, 'link_invalido')
})

test('redefinir-senha: senhas diferentes ou curtas = 422 (sem chamar o Supabase)', async () => {
  chamadas.length = 0
  simular(200, {})
  const h = { authorization: 'Bearer token-recuperacao' }
  assert.equal(
    (await post('/auth/redefinir-senha', { password: 'novaSenha123', confirmar_senha: 'outra' }, h))
      .statusCode,
    422,
  )
  assert.equal(
    (await post('/auth/redefinir-senha', { password: 'curta', confirmar_senha: 'curta' }, h))
      .statusCode,
    422,
  )
  assert.equal(chamadas.length, 0)
})

test('redefinir-senha: sucesso chama PUT /auth/v1/user com o token do link', async () => {
  chamadas.length = 0
  simular(200, { id: 'u1' })
  const r = await post(
    '/auth/redefinir-senha',
    { password: 'novaSenha123', confirmar_senha: 'novaSenha123' },
    { authorization: 'Bearer token-recuperacao' },
  )
  assert.equal(r.statusCode, 200)
  assert.equal(chamadas.length, 1)
  assert.equal(chamadas[0]?.metodo, 'PUT')
  assert.match(chamadas[0]?.url ?? '', /\/auth\/v1\/user$/)
  assert.equal(chamadas[0]?.auth, 'Bearer token-recuperacao')
  assert.deepEqual(chamadas[0]?.corpo, { password: 'novaSenha123' })
})

test('redefinir-senha: erros do Supabase viram respostas em português', async () => {
  const h = { authorization: 'Bearer token-recuperacao' }
  const corpo = { password: 'novaSenha123', confirmar_senha: 'novaSenha123' }

  simular(422, { error_code: 'same_password', msg: 'x' })
  const igual = await post('/auth/redefinir-senha', corpo, h)
  assert.equal(igual.statusCode, 422)
  assert.equal(igual.json().erro, 'senha_igual')

  simular(401, { msg: 'invalid JWT' })
  const expirado = await post('/auth/redefinir-senha', corpo, h)
  assert.equal(expirado.statusCode, 401)
  assert.equal(expirado.json().erro, 'link_invalido')

  simular(500, {})
  assert.equal((await post('/auth/redefinir-senha', corpo, h)).statusCode, 503)
})

test('alterar-senha: sem token = 401', async () => {
  const r = await post('/auth/alterar-senha', {
    senha_atual: 'antiga123',
    password: 'novaSenha123',
    confirmar_senha: 'novaSenha123',
  })
  assert.equal(r.statusCode, 401)
})
