import type { FastifyReply, FastifyRequest } from 'fastify'
import type { SupabaseClient, User } from '@supabase/supabase-js'
import { clienteDoUsuario } from './supabase.ts'

declare module 'fastify' {
  interface FastifyRequest {
    db: SupabaseClient
    userId: string
    userEmail: string | null
  }
}

// alteração Pedro: antes bastava um Bearer válido; os claims vinculam a sessão validada à identidade, validade e nível de acesso.
export function lerClaims(token: string): { sub?: string; exp?: number; aal?: string } {
  const partes = token.split('.')
  if (partes.length !== 3 || partes.some((parte) => !parte)) return {}
  try {
    return JSON.parse(Buffer.from(partes[1]!, 'base64url').toString('utf8')) ?? {}
  } catch {
    return {}
  }
}

export async function validarSessao(
  req: FastifyRequest,
  reply: FastifyReply,
): Promise<{ db: SupabaseClient; user: User; nivel: string | undefined } | undefined> {
  const cabecalho = req.headers.authorization
  const token = cabecalho?.startsWith('Bearer ') ? cabecalho.slice(7).trim() : ''
  if (token) {
    const claims = lerClaims(token)
    if (
      typeof claims.exp === 'number' &&
      Number.isFinite(claims.exp) &&
      claims.exp > Date.now() / 1000
    ) {
      const db = clienteDoUsuario(token)
      const { data, error } = await db.auth.getUser(token)
      // O Auth valida o JWT antes que os claims sejam usados para autorizar.
      if (!error && data.user && claims.sub === data.user.id) {
        return { db, user: data.user, nivel: claims.aal }
      }
    }
  }
  reply.code(401).send({ erro: 'nao_autenticado', mensagem: 'Sessão inválida ou expirada.' })
}

export async function autenticar(req: FastifyRequest, reply: FastifyReply) {
  const sessao = await validarSessao(req, reply)
  if (!sessao) return
  if (sessao.nivel !== 'aal2') {
    return reply
      .code(403)
      .send({ erro: 'aal2_necessario', mensagem: 'Confirme a verificação em duas etapas.' })
  }

  req.db = sessao.db
  req.userId = sessao.user.id
  req.userEmail = sessao.user.email ?? null
}
