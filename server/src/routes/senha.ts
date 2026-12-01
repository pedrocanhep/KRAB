import type { FastifyInstance, FastifyRequest } from 'fastify'
import { createClient } from '@supabase/supabase-js'
import { autenticar } from '../auth.ts'
import { config } from '../config.ts'
import { criarLimitador } from '../limitador.ts'
import {
  alterarSenhaSchema,
  esqueciSenhaSchema,
  redefinirSenhaSchema,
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

// Para onde o link do e-mail de recuperação leva. Precisa estar nas "Redirect URLs" do Supabase.
// O token chega no #fragmento (access_token, type=recovery); o frontend o envia no header Bearer.
const urlRedefinicao = () => `${config.corsOrigin}/redefinir-senha`

// Um cliente por requisição, sem sessão. "implicit" evita PKCE (que exigiria guardar um verifier).
function clienteAnonimo() {
  return createClient(config.supabaseUrl, config.supabaseAnonKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
      flowType: 'implicit',
    },
  })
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

export async function senhaRoutes(app: FastifyInstance) {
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
      if (error.code === 'over_request_rate_limit' || error.code === 'over_email_send_rate_limit') {
        return reply.code(429).send(MUITAS_TENTATIVAS)
      }
      if (!error.status || error.status >= 500) return reply.code(503).send(INDISPONIVEL)
      req.log.warn({ code: error.code, status: error.status }, 'falha ao enviar recuperação de senha')
    }
    return {
      mensagem: 'Se existir uma conta com esse e-mail, enviamos um link para redefinir a senha.',
    }
  })

  // 2) Define a senha nova com o token do link de recuperação (header Authorization: Bearer ...).
  app.post('/auth/redefinir-senha', async (req, reply) => {
    reply.header('Cache-Control', 'no-store')
    if (!permitirRedefinir(req.ip)) return reply.code(429).send(MUITAS_TENTATIVAS)

    const token = tokenDoCabecalho(req)
    if (!token) {
      return reply.code(401).send({
        erro: 'link_invalido',
        mensagem: 'Link inválido ou expirado. Peça um novo e-mail de recuperação.',
      })
    }
    const dados = redefinirSenhaSchema.parse(req.body)

    const falha = await atualizarSenha(token, dados.password)
    if (falha) return reply.code(falha.status).send(falha.corpo)
    return { mensagem: 'Senha alterada. Entre com a nova senha.' }
  })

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