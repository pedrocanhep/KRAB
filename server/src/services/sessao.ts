import type { FastifyReply, FastifyRequest } from 'fastify'
import { config } from '../config.ts'

// alteração Pedro: o refresh token era descartado após TOTP. O proxy de mesma origem
// permite guardá-lo em um cookie exclusivo das rotas de autenticação do navegador.
const seguro = config.corsOrigin.startsWith('https:')
const nome = seguro ? '__Secure-krab-refresh' : 'krab-refresh'
const atributos = `Path=/api/auth; HttpOnly; SameSite=Strict${seguro ? '; Secure' : ''}`
const seteDias = 7 * 24 * 60 * 60

export function origemDaSessao(req: FastifyRequest) {
  return req.headers.origin === config.corsOrigin
}

export function gravarCookieSessao(reply: FastifyReply, token: string) {
  reply.header(
    'Set-Cookie',
    `${nome}=${encodeURIComponent(token)}; ${atributos}; Max-Age=${seteDias}`,
  )
}

export function limparCookieSessao(reply: FastifyReply) {
  reply.header('Set-Cookie', `${nome}=; ${atributos}; Max-Age=0`)
}

export function lerCookieSessao(req: FastifyRequest) {
  const cookies = req.headers.cookie?.split(';') ?? []
  const correspondencias = cookies
    .map((cookie) => cookie.trim())
    .filter((c) => c.startsWith(`${nome}=`))
  if (correspondencias.length !== 1) return ''
  try {
    return decodeURIComponent(correspondencias[0]!.slice(nome.length + 1))
  } catch {
    return ''
  }
}
