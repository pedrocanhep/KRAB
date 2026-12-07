import { randomUUID } from 'node:crypto'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { clienteAnonimo } from '../supabase.ts'
import { autenticar, lerClaims } from '../auth.ts'
import { config } from '../config.ts'
import { criarLimitador } from '../limitador.ts'
import {
  alterarSenhaSchema,
  esqueciSenhaSchema,
  redefinirSenhaSchema,
  redefinirSenhaTotpSchema,
} from '../schemas/senha.ts'

const JANELA_MS = 15 * 60 * 1000
const permitirEsqueci = criarLimitador(3, JANELA_MS) // por IP (dispara e-mail)
const permitirRedefinir = criarLimitador(5, JANELA_MS) // por IP
const permitirAlterar = criarLimitador(5, JANELA_MS) // por usuário

const MUITAS_TENTATIVAS = {
  erro: 'muitas_tentativas',
  mensagem: 'Muitas tentativas. Aguarde alguns minutos e tente novamente.',
}
const INDISPONIVEL = {
  erro: 'servico_indisponivel',
  mensagem: 'Não foi possível concluir agora. Tente novamente.',
}

// alteração Pedro: o link usava um JWT em fluxo implícito. O template de
// recuperação aponta para esta URL com o token_hash no fragmento.
const urlRedefinicao = () => `${config.corsOrigin}/redefinir-senha`
const LINK_INVALIDO = {
  erro: 'link_invalido',
  mensagem: 'Link inválido ou expirado. Peça um novo e-mail de recuperação.',
}

function tokenDoCabecalho(req: FastifyRequest): string {
  const cabecalho = req.headers.authorization
  return cabecalho?.startsWith('Bearer ') ? cabecalho.slice(7).trim() : ''
}

type Falha = { status: number; corpo: { erro: string; mensagem: string } }

// Troca a senha de quem tem o token (de recuperação OU de sessão) direto na API do Supabase Auth.
// Usamos fetch porque o supabase-js só atualiza o usuário quando guarda uma sessão.
async function atualizarSenha(token: string, novaSenha: string): Promise<Falha | null> {
  let resposta: Response
  try {
    resposta = await fetch(`${config.supabaseUrl}/auth/v1/user`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        apikey: config.supabaseAnonKey,
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ password: novaSenha }),
    })
  } catch {
    return { status: 503, corpo: INDISPONIVEL }
  }
  if (resposta.ok) return null

  const corpo = (await resposta.json().catch(() => null)) as {
    error_code?: string
    code?: string | number
  } | null
  const codigo = corpo?.error_code ?? (typeof corpo?.code === 'string' ? corpo.code : '')

  if (codigo === 'same_password') {
    return {
      status: 422,
      corpo: { erro: 'senha_igual', mensagem: 'A nova senha deve ser diferente da atual.' },
    }
  }
  if (codigo === 'weak_password') {
    return {
      status: 422,
      corpo: { erro: 'senha_fraca', mensagem: 'Senha fraca. Misture letras e números.' },
    }
  }
  if (codigo === 'reauthentication_needed' || codigo === 'reauthentication_not_valid') {
    return {
      status: 403,
      corpo: {
        erro: 'reautenticacao_necessaria',
        mensagem: 'Por segurança, entre novamente e tente de novo.',
      },
    }
  }
  if (resposta.status === 401 || resposta.status === 403) {
    return {
      status: 401,
      corpo: {
        erro: 'link_invalido',
        mensagem: 'Link inválido ou expirado. Peça um novo e-mail de recuperação.',
      },
    }
  }
  if (resposta.status === 429) return { status: 429, corpo: MUITAS_TENTATIVAS }
  if (resposta.status >= 500) return { status: 503, corpo: INDISPONIVEL }
  return {
    status: 422,
    corpo: { erro: 'dados_invalidos', mensagem: 'Não foi possível alterar a senha.' },
  }
}

// alteração Pedro: o link já foi consumido quando o Supabase exige AAL2.
// A sessão de recuperação fica no processo, separada da sessão financeira.
type ClienteRecuperacao = ReturnType<typeof clienteAnonimo>
const recuperacoes = new Map<
  string,
  {
    supabase: ClienteRecuperacao
    fatores: { id: string; nome?: string }[]
    expiraEm: number
    tentativas: number
    usuario: string
  }
>()

async function encerrarRecuperacao(supabase: ClienteRecuperacao, req: FastifyRequest) {
  const { error } = await supabase.auth.signOut({ scope: 'local' })
  if (error) req.log.warn({ code: error.code }, 'falha ao encerrar sessão de recuperação')
}

async function concluirRedefinicao(
  supabase: ClienteRecuperacao,
  token: string,
  password: string,
  req: FastifyRequest,
  reply: FastifyReply,
) {
  const falha = await atualizarSenha(token, password)
  await encerrarRecuperacao(supabase, req)
  if (falha) {
    return reply.code(falha.status).send({
      erro: 'link_consumido',
      mensagem: `${falha.corpo.mensagem} Para tentar novamente, solicite um novo link.`,
    })
  }
  return { mensagem: 'Senha alterada. Entre com a nova senha.' }
}

export async function recuperacaoSenhaRoutes(app: FastifyInstance) {
  // 1) "Esqueci minha senha": envia o e-mail com o link. Resposta sempre igual, exista ou não o
  //    e-mail, para não revelar quem tem cadastro.
  app.post('/auth/esqueci-senha', async (req, reply) => {
    reply.header('Cache-Control', 'no-store')
    if (!permitirEsqueci(req.ip)) return reply.code(429).send(MUITAS_TENTATIVAS)

    const { email } = esqueciSenhaSchema.parse(req.body)
    const { error } = await clienteAnonimo().auth.resetPasswordForEmail(email, {
      redirectTo: urlRedefinicao(),
    })

    if (error) {
      // alteração Pedro: erros e limites do provedor podiam depender da existência
      // da conta. O limite por IP continua público e o erro do envio fica no servidor.
      req.log.warn(
        { code: error.code, status: error.status },
        'falha ao enviar recuperação de senha',
      )
    }
    return {
      mensagem: 'Se existir uma conta com esse e-mail, enviamos um link para redefinir a senha.',
    }
  })

  // alteração Pedro: qualquer Bearer podia servir como recuperação. O Auth
  // agora consome o código com o tipo recovery e exige o TOTP já cadastrado.
  app.post('/auth/redefinir-senha', async (req, reply) => {
    reply.header('Cache-Control', 'no-store')
    if (!permitirRedefinir(req.ip)) return reply.code(429).send(MUITAS_TENTATIVAS)

    const dados = redefinirSenhaSchema.parse(req.body)
    const supabase = clienteAnonimo()
    const { data, error } = await supabase.auth.verifyOtp({
      token_hash: dados.token_hash,
      type: 'recovery',
    })
    if (error?.status === 429) return reply.code(429).send(MUITAS_TENTATIVAS)
    if (error && (!error.status || error.status >= 500)) return reply.code(503).send(INDISPONIVEL)
    if (error || !data.session) return reply.code(401).send(LINK_INVALIDO)

    const { data: usuario } = await supabase.auth.getUser(data.session.access_token)
    if (!usuario.user) {
      await encerrarRecuperacao(supabase, req)
      return reply.code(401).send(LINK_INVALIDO)
    }

    const verificados = (usuario.user.factors ?? []).filter((fator) => fator.status === 'verified')
    if (!verificados.length) {
      return concluirRedefinicao(supabase, data.session.access_token, dados.password, req, reply)
    }

    const fatores = verificados
      .filter((fator) => fator.factor_type === 'totp')
      .map((fator) => ({ id: fator.id, nome: fator.friendly_name }))
    const expiraEm = Math.min(Date.now() + 5 * 60_000, (data.session.expires_at ?? 0) * 1000)
    if (!fatores.length || expiraEm <= Date.now() || recuperacoes.size >= 1000) {
      await encerrarRecuperacao(supabase, req)
      return reply.code(503).send({
        erro: 'link_consumido',
        mensagem: 'Não foi possível preparar o autenticador. Solicite um novo link.',
      })
    }
    const desafio = randomUUID()
    recuperacoes.set(desafio, {
      supabase,
      fatores,
      expiraEm,
      tentativas: 0,
      usuario: usuario.user.id,
    })
    setTimeout(() => recuperacoes.delete(desafio), expiraEm - Date.now()).unref()
    return reply.code(202).send({ desafio, fatores })
  })

  app.post('/auth/redefinir-senha/totp', async (req, reply) => {
    reply.header('Cache-Control', 'no-store')
    if (!permitirRedefinir(req.ip)) return reply.code(429).send(MUITAS_TENTATIVAS)
    const dados = redefinirSenhaTotpSchema.parse(req.body)
    const pedido = recuperacoes.get(dados.desafio)
    if (
      !pedido ||
      pedido.expiraEm <= Date.now() ||
      !pedido.fatores.some((fator) => fator.id === dados.fator_id)
    ) {
      if (pedido && pedido.expiraEm <= Date.now()) recuperacoes.delete(dados.desafio)
      return reply.code(401).send(LINK_INVALIDO)
    }

    // Uma requisição por desafio. Um erro de código permite nova tentativa
    // dentro do prazo, até cinco vezes, com o mesmo autenticador.
    recuperacoes.delete(dados.desafio)
    const { data, error } = await pedido.supabase.auth.mfa.challengeAndVerify({
      factorId: dados.fator_id,
      code: dados.codigo,
    })
    if (error) {
      if (error.code === 'mfa_verification_failed' || error.code === 'mfa_challenge_expired') {
        pedido.tentativas++
        if (pedido.tentativas < 5 && pedido.expiraEm > Date.now()) {
          recuperacoes.set(dados.desafio, pedido)
          return reply.code(422).send({
            erro: 'codigo_invalido',
            mensagem: 'Código inválido ou expirado. Digite um novo código do autenticador.',
          })
        }
      }
      await encerrarRecuperacao(pedido.supabase, req)
      return reply.code(401).send(LINK_INVALIDO)
    }
    const claims = lerClaims(data.access_token)
    if (claims.aal !== 'aal2' || claims.sub !== pedido.usuario) {
      await encerrarRecuperacao(pedido.supabase, req)
      return reply.code(401).send(LINK_INVALIDO)
    }
    return concluirRedefinicao(pedido.supabase, data.access_token, dados.password, req, reply)
  })
}

// alteração Pedro: a recuperação voltou a ser registrada separadamente
// da alteração de senha para quem já está autenticado.
export async function senhaRoutes(app: FastifyInstance) {
  // 3) Usuário logado troca a própria senha (confere a senha atual antes).
  //    Erro de senha atual = 422 (e não 401), porque o frontend trata 401 como sessão expirada.
  app.post('/auth/alterar-senha', { preHandler: autenticar }, async (req, reply) => {
    reply.header('Cache-Control', 'no-store')
    if (!permitirAlterar(req.userId)) return reply.code(429).send(MUITAS_TENTATIVAS)

    const dados = alterarSenhaSchema.parse(req.body)
    if (!req.userEmail) {
      return reply.code(422).send({
        erro: 'sem_senha',
        mensagem: 'Esta conta não tem senha. Use "Esqueci minha senha" para criar uma.',
      })
    }

    const { error } = await clienteAnonimo().auth.signInWithPassword({
      email: req.userEmail,
      password: dados.senha_atual,
    })
    if (error) {
      if (error.status === 400 || error.status === 401 || error.status === 422) {
        return reply
          .code(422)
          .send({ erro: 'senha_atual_incorreta', mensagem: 'A senha atual está incorreta.' })
      }
      return reply.code(503).send(INDISPONIVEL)
    }

    const falha = await atualizarSenha(tokenDoCabecalho(req), dados.password)
    if (falha) return reply.code(falha.status).send(falha.corpo)
    return { mensagem: 'Senha alterada com sucesso.' }
  })
}
