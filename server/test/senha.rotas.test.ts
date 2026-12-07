import { after, test } from 'node:test'
import assert from 'node:assert/strict'

// A config lê estas variáveis ao ser importada, então elas vêm ANTES dos imports dinâmicos.
process.env.SUPABASE_URL = 'http://supabase.teste'
process.env.SUPABASE_ANON_KEY = 'chave-anon-de-teste'
process.env.CORS_ORIGIN = 'http://localhost:5173'

// alteração Pedro: recuperação e alteração autenticada são plugins independentes.
const { recuperacaoSenhaRoutes, senhaRoutes } = await import('../src/routes/senha.ts')
const { default: Fastify } = await import('fastify')
const { ZodError } = await import('zod')
const app = Fastify()
app.register(recuperacaoSenhaRoutes)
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

const recuperar = {
  token_hash: 'codigo-de-uso-unico',
  password: 'novaSenha123',
  confirmar_senha: 'novaSenha123',
}

test('redefinir-senha não aceita Bearer de login como prova de recuperação', async () => {
  chamadas.length = 0
  simular(200, {})
  const r = await post(
    '/auth/redefinir-senha',
    {
      password: recuperar.password,
      confirmar_senha: recuperar.confirmar_senha,
    },
    { authorization: 'Bearer token-regular' },
  )
  assert.equal(r.statusCode, 422)
  assert.equal(chamadas.length, 0)
})

test('redefinir-senha valida as senhas antes de consumir o link', async () => {
  chamadas.length = 0
  simular(200, {})
  assert.equal(
    (await post('/auth/redefinir-senha', { ...recuperar, confirmar_senha: 'outra' })).statusCode,
    422,
  )
  assert.equal(
    (
      await post('/auth/redefinir-senha', {
        ...recuperar,
        password: 'curta',
        confirmar_senha: 'curta',
      })
    ).statusCode,
    422,
  )
  assert.equal(chamadas.length, 0)
})

test('redefinir-senha troca apenas a senha após verify recovery e encerra a sessão temporária', async (t) => {
  const caminhos: string[] = []
  t.mock.method(globalThis, 'fetch', async (input: string | URL, init?: RequestInit) => {
    const { pathname } = new URL(input)
    caminhos.push(pathname)
    if (pathname.endsWith('/verify')) {
      const dados = JSON.parse(String(init?.body))
      assert.equal(dados.type, 'recovery')
      assert.equal(dados.token_hash, recuperar.token_hash)
      return Response.json({
        access_token: 'token-recuperacao',
        refresh_token: 'token-descartavel',
        expires_in: 3600,
        token_type: 'bearer',
        user: { id: 'u1' },
      })
    }
    assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer token-recuperacao')
    if (pathname.endsWith('/user') && init?.method === 'PUT') {
      assert.deepEqual(JSON.parse(String(init.body)), { password: recuperar.password })
      return Response.json({ id: 'u1' })
    }
    if (pathname.endsWith('/user')) return Response.json({ id: 'u1', factors: [] })
    return new Response(null, { status: 204 })
  })
  const r = await post('/auth/redefinir-senha', recuperar)
  assert.equal(r.statusCode, 200)
  assert.deepEqual(caminhos, [
    '/auth/v1/verify',
    '/auth/v1/user',
    '/auth/v1/user',
    '/auth/v1/logout',
  ])
  assert.equal(r.headers['set-cookie'], undefined)
  assert.deepEqual(Object.keys(r.json()), ['mensagem'])
})

test('redefinir-senha não atualiza usuário com link expirado ou consumido', async () => {
  chamadas.length = 0
  simular(403, { error_code: 'otp_expired', msg: 'expired', code: 403 })
  const r = await post('/auth/redefinir-senha', recuperar)
  assert.equal(r.statusCode, 401)
  assert.equal(r.json().erro, 'link_invalido')
  assert.equal(chamadas.length, 1)
})

test('alterar-senha: sem token = 401', async () => {
  const r = await post('/auth/alterar-senha', {
    senha_atual: 'antiga123',
    password: 'novaSenha123',
    confirmar_senha: 'novaSenha123',
  })
  assert.equal(r.statusCode, 401)
})
