import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createPinia, setActivePinia } from 'pinia'
import { useAuthStore } from '../src/stores/auth.ts'
import { prepararTotp, verificarTotp, SessaoInicialExpirada } from '../src/services/auth.ts'

const sessao = { access_token: 'sessao-inicial', expires_at: Date.now() / 1000 + 3600 }
const signal = new AbortController().signal

test('store financeira aceita só AAL2 vigente', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 401 }))
  setActivePinia(createPinia())
  const auth = useAuthStore()
  const jwt = (aal: string) =>
    `cabecalho.${Buffer.from(JSON.stringify({ aal })).toString('base64url')}.assinatura-simulada`
  assert.throws(
    () => auth.definirSessao(jwt('aal1'), sessao.expires_at),
    /verificação em duas etapas/,
  )
  await assert.rejects(auth.obterToken(), /Sessão ausente/)
  assert.throws(() => auth.definirSessao(jwt('aal2'), 0), /verificação em duas etapas/)
  auth.definirSessao(jwt('aal2'), sessao.expires_at)
  assert.equal(await auth.obterToken(), jwt('aal2'))
  auth.invalidarToken()
  await assert.rejects(auth.obterToken(), /Sessão ausente/)
})

test('etapa TOTP usa sessão inicial só para o Auth e preserva zero à esquerda', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.equal(new Headers(init.headers).get('authorization'), 'Bearer sessao-inicial')
    if (url.endsWith('/preparar')) {
      return Response.json({
        fatores: [{ id: 'fator' }],
        qr_code: 'data:image/svg+xml,fixture',
        secret: 'somente-teste',
      })
    }
    assert.ok(url.endsWith('/verificar'))
    assert.deepEqual(JSON.parse(String(init.body)), { fator_id: 'fator', codigo: '012345' })
    return Response.json({ mensagem: 'Código inválido ou expirado.' }, { status: 422 })
  })
  const preparo = await prepararTotp(sessao, signal)
  assert.equal(preparo.fatores[0]?.id, 'fator')
  assert.equal(preparo.secret, 'somente-teste')
  await assert.rejects(verificarTotp(sessao, 'fator', '012345', signal), /Código inválido/)
  await assert.rejects(prepararTotp({ ...sessao, expires_at: 0 }, signal), SessaoInicialExpirada)
  assert.equal(fetch.mock.callCount(), 2)
})

test('restauração compartilha uma chamada e logout impede restauração involuntária', async (t) => {
  setActivePinia(createPinia())
  const auth = useAuthStore()
  const token = `cabecalho.${Buffer.from(JSON.stringify({ aal: 'aal2' })).toString('base64url')}.assinatura-simulada`
  const fetch = t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.equal(init.credentials, 'same-origin')
    if (url.endsWith('/auth/sair')) return new Response(null, { status: 204 })
    assert.ok(url.endsWith('/auth/sessao'))
    return Response.json({ access_token: token, expires_at: sessao.expires_at })
  })

  const resultado = await Promise.all([auth.restaurar(), auth.obterToken(), auth.obterToken()])
  assert.deepEqual(resultado, [undefined, token, token])
  assert.equal(fetch.mock.callCount(), 1)
  await auth.sair()
  await assert.rejects(auth.obterToken(), /Sessão ausente/)
  assert.equal(fetch.mock.callCount(), 2)
})
