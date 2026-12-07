import Fastify from 'fastify'
import cors from '@fastify/cors'
import { ZodError } from 'zod'
import { config } from './config.ts'
import { authRoutes } from './routes/auth.ts'
import { totpRoutes } from './routes/totp.ts'
import { atividadesRoutes } from './routes/atividades.ts'
import { contasRoutes } from './routes/contas.ts'
import { despesasRoutes } from './routes/despesas.ts'
import { receitasRoutes } from './routes/receitas.ts'
import { resumoDesenvolvimentoRoutes } from './routes/resumo-desenvolvimento.ts'
import { relatoriosRoutes } from './routes/relatorios.ts'
import { perfilRoutes } from './routes/perfil.ts'
import { recuperacaoSenhaRoutes } from './routes/senha.ts'
import { cadastroRoutes } from './routes/cadastro.ts'

export function buildApp() {
  // Atrás de proxy/host (Render, Railway, Nginx...) use TRUST_PROXY=true para req.ip ser o do cliente;
  // senão os limitadores de tentativas enxergam todos como o mesmo IP.
  const app = Fastify({ logger: true, trustProxy: process.env.TRUST_PROXY === 'true' })

  // alteração Pedro: apenas algumas rotas de Auth impediam cache; todas as respostas da API usam no-store.
  app.addHook('onRequest', async (_req, reply) => {
    reply.header('Cache-Control', 'no-store')
    reply.header('X-Content-Type-Options', 'nosniff')
  })
  // alteração Pedro: o preflight padrão omitia PUT, PATCH e DELETE, usados pelas rotas ativas.
  app.register(cors, {
    origin: config.corsOrigin,
    methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'],
    // alteração Pedro: CORS não permitia Idempotency-Key; agora permite cadastros financeiros entre origens distintas.
    allowedHeaders: ['Authorization', 'Content-Type', 'Idempotency-Key'],
  })
  app.register(perfilRoutes)
  app.register(cadastroRoutes)
  // alteração Pedro: a recuperação estava desativada. Registramos apenas as rotas públicas do fluxo revisado.
  app.register(recuperacaoSenhaRoutes)

  app.get('/health', async () => ({ status: 'ok' }))
  app.register(authRoutes)
  // alteração Pedro: login sem segundo fator e rotas de recorrência e histórico estavam ativos; só o TOTP entra no escopo desta versão.
  app.register(totpRoutes)
  app.register(receitasRoutes)
  app.register(despesasRoutes)
  app.register(contasRoutes)
  app.register(atividadesRoutes)
  app.register(relatoriosRoutes)
  app.register(resumoDesenvolvimentoRoutes)

  app.setErrorHandler((error, _req, reply) => {
    if (error instanceof ZodError) {
      return reply.code(422).send({
        erro: 'dados_invalidos',
        detalhes: error.issues.map((i) => ({ campo: i.path.join('.'), mensagem: i.message })),
      })
    }
    const status = (error as { statusCode?: number }).statusCode ?? 500
    if (status < 500) {
      return reply
        .code(status)
        .send({ erro: 'requisicao_invalida', mensagem: (error as Error).message })
    }
    app.log.error(error)
    return reply.code(500).send({ erro: 'erro_interno', mensagem: 'Erro interno do servidor.' })
  })

  return app
}
