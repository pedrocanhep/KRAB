import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { lerClaims } from '../auth.ts'
import { clienteAnonimo } from '../supabase.ts'
import {
  gravarCookieSessao,
  lerCookieSessao,
  limparCookieSessao,
  origemDaSessao,
} from '../services/sessao.ts'
import { criarLimitador } from '../limitador.ts'

const loginSchema = z
  .object({
    email: z.string().trim().email(),
    // Senhas são enviadas exatamente como digitadas, sem trim.
    password: z.string().min(1),
  })
  .strict()

// Freio de tentativas por IP (o frontend já trata o 429). Em memória: reiniciar o servidor zera.
const permitirLogin = criarLimitador(10, 15 * 60 * 1000)

// alteração Pedro: a API só entregava o access token de login. Renovação e logout
// agora usam o cookie emitido após TOTP, com validação estrita de Origin contra CSRF.
async function renovarSessao(req: FastifyRequest, reply: FastifyReply, sair: boolean) {
  if (!origemDaSessao(req)) {
    return reply.code(403).send({ mensagem: 'Origem da sessão inválida.' })
  }
  const ausente = () => {
    limparCookieSessao(reply)
    if (sair) return reply.code(204).send()
    return reply.code(401).send({ mensagem: 'Sessão inválida ou expirada.' })
  }
  const indisponivel = () =>
    reply.code(503).send({ mensagem: 'Não foi possível acessar a sessão. Tente novamente.' })
  const refreshToken = lerCookieSessao(req)
  if (!refreshToken) return ausente()

  const supabase = clienteAnonimo()
  const { data, error } = await supabase.auth.refreshSession({ refresh_token: refreshToken })
  if (error) {
    if (
      error.code === 'refresh_token_not_found' ||
      error.code === 'refresh_token_already_used' ||
      error.code === 'session_not_found' ||
      error.code === 'session_expired' ||
      error.status === 401 ||
      error.status === 403
    )
      return ausente()
    return indisponivel()
  }
  const sessao = data.session
  if (!sessao) return ausente()
  const claims = lerClaims(sessao.access_token)
  if (
    !sair &&
    (claims.aal !== 'aal2' ||
      claims.sub !== data.user?.id ||
      typeof claims.exp !== 'number' ||
      !Number.isFinite(claims.exp) ||
      claims.exp <= Date.now() / 1000)
  ) {
    await supabase.auth.signOut({ scope: 'local' })
    return ausente()
  }

  if (sair) {
    // A renovação pode ter rotacionado o token. Se a revogação falhar, mantenha
    // a sessão renovável para permitir nova tentativa de logout.
    const resultado = await supabase.auth.signOut({ scope: 'local' })
    if (resultado.error) {
      gravarCookieSessao(reply, sessao.refresh_token)
      return indisponivel()
    }
    return ausente()
  }

  gravarCookieSessao(reply, sessao.refresh_token)
  return { access_token: sessao.access_token, expires_at: claims.exp }
}

export async function authRoutes(app: FastifyInstance) {
  // O login é público; as demais rotas continuam com sua validação Bearer atual.
  app.post('/auth/login', async (req, reply) => {
    if (!permitirLogin(req.ip)) {
      reply.header('Cache-Control', 'no-store')
      return reply.code(429).send({
        erro: 'muitas_tentativas',
        mensagem: 'Muitas tentativas. Aguarde alguns minutos e tente novamente.',
      })
    }
    const credenciais = loginSchema.parse(req.body)
    // Um cliente por requisição evita compartilhar sessões entre usuários.
    // Não persistimos sessão nem iniciamos renovação automática no servidor.
    const supabase = clienteAnonimo()
    const { data, error } = await supabase.auth.signInWithPassword(credenciais)
    // Respostas de autenticação não devem ser armazenadas em cache.
    reply.header('Cache-Control', 'no-store')
    if (error || !data.session) {
      if (error && error.status !== 400 && error.status !== 401 && error.status !== 422) {
        return reply
          .code(503)
          .send({ mensagem: 'Não foi possível realizar o login. Tente novamente.' })
      }
      return reply
        .code(401)
        .send({ mensagem: 'E-mail ou senha inválidos, ou usuário não confirmado.' })
    }
    // O refresh token fornecido pelo Supabase não é repassado ao navegador.
    return { access_token: data.session.access_token, expires_at: data.session.expires_at }
  })

  app.post('/auth/sessao', (req, reply) => renovarSessao(req, reply, false))
  app.post('/auth/sair', (req, reply) => renovarSessao(req, reply, true))

  // alteração Pedro: a rota iniciava OAuth implícito sem callback na aplicação; Google fica indisponível nesta entrega.
}
