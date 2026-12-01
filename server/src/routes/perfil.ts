import type { FastifyInstance } from 'fastify'
import { autenticar } from '../auth.ts'
import { responderErroDb } from '../errors.ts'
import { salvarPerfilSchema } from '../schemas/perfil.ts'

export async function perfilRoutes(app: FastifyInstance) {
  app.addHook('preHandler', autenticar)

  // Perfil do usuário logado (o RLS garante que só vem o dele).
  // Quem ainda não salvou o nome recebe 200 com { nome: null }, para a tela usar um texto padrão.
  app.get('/perfil', async (req, reply) => {
    // alteração Pedro: a leitura dependia apenas do filtro implícito da RLS; explicita o titular validado e admite zero linhas.
    const { data, error } = await req.db
      .from('perfil')
      .select('*')
      .eq('user_id', req.userId)
      .maybeSingle()
    if (error) return responderErroDb(reply, error)
    // O e-mail vem do token já validado (Supabase Auth); não é gravado nem duplicado na tabela perfil.
    return { ...(data ?? { nome: null }), email: req.userEmail }
  })

  // Cria o perfil na primeira vez e atualiza nas seguintes.
  app.put('/perfil', async (req, reply) => {
    const body = salvarPerfilSchema.parse(req.body)

    // alteração Pedro: a gravação presumia um objeto e ocultava falhas do contrato; exige um único perfil retornado pelo upsert e distingue falhas de configuração.
    const { data, error } = await req.db.rpc('salvar_perfil', { p_nome: body.nome }).single()
    if (error?.code === 'PGRST202' || error?.code === '42883') {
      req.log.error({ code: error.code }, 'RPC de perfil indisponível')
      return reply
        .code(503)
        .send({ mensagem: 'A atualização de perfil está indisponível no servidor.' })
    }
    if (error?.code === '42501' && error.message !== 'aal2_necessario') {
      req.log.error({ code: error.code }, 'acesso recusado pelo banco ao atualizar perfil')
      return reply.code(403).send({ mensagem: 'O servidor recusou a atualização do seu perfil.' })
    }
    if (error) return responderErroDb(reply, error)
    // alteração Pedro: o e-mail só vinha na leitura; a resposta ao salvar também usa a identidade autenticada.
    if (!data || typeof data !== 'object' || !('nome' in data) || typeof data.nome !== 'string') {
      return reply.code(500).send({ mensagem: 'O servidor não confirmou o nome salvo.' })
    }
    return { ...data, email: req.userEmail }
  })
}
