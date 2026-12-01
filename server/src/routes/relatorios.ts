import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { autenticar } from '../auth.ts'
import { responderErroDb } from '../errors.ts'
import { dashboardSchema, extratoSchema, relatorioSchema } from '../schemas/relatorio.ts'

const relatorioPorCategoria =
  (tipo: 'receitas' | 'despesas') => async (req: FastifyRequest, reply: FastifyReply) => {
    const f = relatorioSchema.parse(req.query)

    // alteração Pedro: categorias apenas agrupavam; o parâmetro agora restringe o conjunto antes da agregação.
    const { data, error } = await req.db.rpc('relatorio_categorias', {
      p_tipo: tipo,
      p_de: f.de,
      p_ate: f.ate,
      p_conta_id: f.conta_id ?? null,
      ...(f.categoria ? { p_categoria: f.categoria } : {}),
    })
    if (error) return responderErroDb(reply, error)
    return data
  }

export async function relatoriosRoutes(app: FastifyInstance) {
  app.addHook('preHandler', autenticar)

  app.get('/extrato', async (req, reply) => {
    const f = extratoSchema.parse(req.query)

    // alteração Pedro: categoria apenas ordenava; o filtro é enviado ao banco antes da paginação.
    const { data, error } = await req.db.rpc('extrato', {
      p_de: f.de,
      p_ate: f.ate,
      p_conta_id: f.conta_id ?? null,
      ...(f.categoria ? { p_categoria: f.categoria } : {}),
      p_tipo: f.tipo,
      p_ordem: f.ordem,
      p_limit: f.limit,
      p_offset: f.offset,
    })
    if (error) return responderErroDb(reply, error)
    return data
  })

  app.get('/relatorios/receitas', relatorioPorCategoria('receitas'))
  app.get('/relatorios/despesas', relatorioPorCategoria('despesas'))

  app.get('/dashboard', async (req, reply) => {
    const { conta_id } = dashboardSchema.parse(req.query)

    if (conta_id) {
      // O RLS esconde contas de outros usuários: sem este teste viria um dashboard zerado em vez de 404.
      const { data: conta, error: erroConta } = await req.db
        .from('conta')
        .select('id')
        .eq('id', conta_id)
        .maybeSingle()
      if (erroConta) return responderErroDb(reply, erroConta)
      if (!conta) return responderErroDb(reply, { message: 'conta_nao_encontrada' })
    }

    // alteração Pedro: o consolidado enviava um parâmetro nulo da nova assinatura; os bancos com a assinatura anterior também aceitam a chamada sem argumentos.
    const { data, error } = await req.db.rpc('dashboard', conta_id ? { p_conta_id: conta_id } : {})
    if (error) return responderErroDb(reply, error)
    return data
  })
}
