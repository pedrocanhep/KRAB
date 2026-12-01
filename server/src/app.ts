import Fastify from 'fastify'
import cors from '@fastify/cors'
import { ZodError } from 'zod'
import { config } from './config.ts'
import { authRoutes } from './routes/auth.ts'
import { atividadesRoutes } from './routes/atividades.ts'
import { contasRoutes } from './routes/contas.ts'
import { despesasRoutes } from './routes/despesas.ts'
import { receitasRoutes } from './routes/receitas.ts'
import { recorrenciasRoutes } from './routes/recorrencias.ts'
import { resumoDesenvolvimentoRoutes } from './routes/resumo-desenvolvimento.ts'
import { relatoriosRoutes } from './routes/relatorios.ts'
import { perfilRoutes } from './routes/perfil.ts'
import { movimentacoesRoutes } from './routes/movimentacoes.ts'
import { cadastroRoutes } from './routes/cadastro.ts'
import { senhaRoutes } from './routes/senha.ts'



export function buildApp() {
  // Atrás de proxy/host (Render, Railway, Nginx...) use TRUST_PROXY=true para req.ip ser o do cliente;
  // senão os limitadores de tentativas enxergam todos como o mesmo IP.
  const app = Fastify({ logger: true, trustProxy: process.env.TRUST_PROXY === 'true' })

  app.register(cors, { origin: config.corsOrigin })
  app.register(perfilRoutes)
  app.register(movimentacoesRoutes)
  app.register(cadastroRoutes)
  app.register(senhaRoutes)

  app.get('/health', async () => ({ status: 'ok' }))
  app.register(authRoutes)
  app.register(receitasRoutes)
  app.register(despesasRoutes)
  app.register(contasRoutes)
  app.register(atividadesRoutes)
  app.register(relatoriosRoutes)
  app.register(resumoDesenvolvimentoRoutes)
  app.register(recorrenciasRoutes)

  app.setErrorHandler((error, _req, reply) => {
    if (error instanceof ZodError) {
      return reply.code(422).send({
        erro: 'dados_invalidos',
        detalhes: error.issues.map((i) => ({ campo: i.path.join('.'), mensagem: i.message })),
      })
    }
    const status = (error as { statusCode?: number }).statusCode ?? 500
    if (status < 500) {
      return reply.code(status).send({ erro: 'requisicao_invalida', mensagem: (error as Error).message })
    }
    app.log.error(error)
    return reply.code(500).send({ erro: 'erro_interno', mensagem: 'Erro interno do servidor.' })
  })

  return app
}
