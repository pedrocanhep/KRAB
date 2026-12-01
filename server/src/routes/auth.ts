import type { FastifyInstance } from 'fastify'
import { createClient } from '@supabase/supabase-js'
import { z } from 'zod'
import { config } from '../config.ts'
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
    const supabase = createClient(config.supabaseUrl, config.supabaseAnonKey, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    })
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

  // Login com Google: devolve a URL do Supabase para o frontend redirecionar o navegador.
  // Sem code_challenge o Supabase usa o fluxo "implicit": ao voltar, o token vem no #fragmento de
  // `${CORS_ORIGIN}/auth/callback` (access_token e expires_at). Essa URL precisa estar nas
  // "Redirect URLs" do Supabase. O provider Google também precisa estar habilitado lá.
  app.get('/auth/google', async (_req, reply) => {
    reply.header('Cache-Control', 'no-store')
    const url = new URL('/auth/v1/authorize', config.supabaseUrl)
    url.searchParams.set('provider', 'google')
    url.searchParams.set('redirect_to', `${config.corsOrigin}/auth/callback`)
    return { url: url.toString() }
  })
}
