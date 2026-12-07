import { URL_API } from './api.ts'

export class LinkRecuperacaoInutilizavel extends Error {}

export interface DesafioRecuperacao {
  desafio: string
  fatores: { id: string; nome?: string }[]
}

async function enviar(caminho: string, dados: object, signal: AbortSignal): Promise<Response> {
  const resposta = await fetch(`${URL_API}/auth/${caminho}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(dados),
    signal,
  })
  if (resposta.ok) return resposta
  const corpo = await resposta.json().catch(() => null)
  if (corpo?.erro === 'link_invalido' || corpo?.erro === 'link_consumido') {
    throw new LinkRecuperacaoInutilizavel(corpo.mensagem)
  }
  if (corpo?.erro === 'codigo_invalido') throw new Error(corpo.mensagem)
  if (resposta.status === 429) throw new Error('Muitas tentativas. Aguarde alguns minutos.')
  if (resposta.status === 422) throw new Error('Confira os dados informados e tente novamente.')
  throw new Error('O serviço está indisponível. Tente novamente em instantes.')
}

async function lerMensagem(resposta: Response): Promise<string> {
  const corpo = await resposta.json().catch(() => null)
  if (typeof corpo?.mensagem !== 'string') {
    throw new Error('Não foi possível confirmar o resultado. Tente novamente.')
  }
  return corpo.mensagem
}

export async function solicitarRecuperacao(email: string, signal: AbortSignal) {
  return lerMensagem(await enviar('esqueci-senha', { email }, signal))
}

export async function redefinirSenha(
  token_hash: string,
  password: string,
  confirmar_senha: string,
  signal: AbortSignal,
): Promise<DesafioRecuperacao | null> {
  const resposta = await enviar(
    'redefinir-senha',
    { token_hash, password, confirmar_senha },
    signal,
  )
  if (resposta.status !== 202) {
    await lerMensagem(resposta)
    return null
  }
  const corpo = (await resposta.json().catch(() => null)) as DesafioRecuperacao | null
  if (!corpo?.desafio || !corpo?.fatores?.length)
    throw new LinkRecuperacaoInutilizavel(
      'Não foi possível preparar o autenticador. Solicite um novo link.',
    )
  return corpo
}

export async function confirmarTotpRecuperacao(
  dados: {
    desafio: string
    fator_id: string
    codigo: string
    password: string
    confirmar_senha: string
  },
  signal: AbortSignal,
) {
  return lerMensagem(await enviar('redefinir-senha/totp', dados, signal))
}
