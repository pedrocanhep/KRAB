import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { autenticar } from '../auth.ts'
import { responderErroDb } from '../errors.ts'
import { LIMITE_ATIVIDADES, listarAtividades } from '../services/atividades.ts'

export async function atividadesRoutes(app: FastifyInstance) {
  app.addHook('preHandler', autenticar)

  app.get('/atividades-recentes', async (req, reply) => {
    // alteração Pedro: a lista era global; o filtro de conta validado acompanha a Home.
    const { conta_id } = z.object({ conta_id: z.uuid().optional() }).parse(req.query)
    const resultado = await listarAtividades(req.db, conta_id)
    if (resultado.error) return responderErroDb(reply, resultado.error)
    return { itens: resultado.itens, limit: LIMITE_ATIVIDADES }
  })
}
