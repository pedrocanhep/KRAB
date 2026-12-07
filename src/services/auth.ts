import { URL_API } from './api.ts'

export interface SessaoLogin {
  access_token: string
  expires_at: number
}

// E-mail e senha são enviados apenas ao endpoint de login, sem logs ou persistência.
export async function fazerLogin(
  email: string,
  password: string,
  signal?: AbortSignal,
): Promise<SessaoLogin> {
  const resposta = await fetch(`${URL_API}/auth/login`, {
    method: 'POST',
    signal,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  })
  if (!resposta.ok) {
    if (resposta.status === 401) {
      throw new Error('E-mail ou senha inválidos, ou usuário não confirmado.')
    }
    if (resposta.status === 422) {
      throw new Error('Informe um e-mail válido e preencha a senha.')
    }
    if (resposta.status === 429)
      throw new Error('Muitas tentativas. Aguarde alguns minutos antes de tentar novamente.')
    throw new Error('O serviço está indisponível no momento. Tente novamente em instantes.')
  }
  return lerSessao(await resposta.json().catch(() => null))
}

function lerSessao(valor: unknown): SessaoLogin {
  const sessao = valor as SessaoLogin | null
  if (
    !sessao ||
    typeof sessao.access_token !== 'string' ||
    !sessao.access_token ||
    typeof sessao.expires_at !== 'number' ||
    !Number.isFinite(sessao.expires_at)
  ) {
    throw new Error('Não foi possível confirmar o acesso. Tente novamente.')
  }
  return sessao
}

export interface PreparoTotp {
  fatores: { id: string; nome?: string }[]
  qr_code?: string
  secret?: string
}

export class SessaoInicialExpirada extends Error {}

async function requisitarTotp(
  caminho: 'preparar' | 'verificar',
  sessao: SessaoLogin,
  signal: AbortSignal,
  dados?: { fator_id: string; codigo: string },
) {
  if (Date.now() >= sessao.expires_at * 1000) throw new SessaoInicialExpirada()
  const resposta = await fetch(`${URL_API}/auth/totp/${caminho}`, {
    method: 'POST',
    signal,
    headers: {
      Authorization: `Bearer ${sessao.access_token}`,
      ...(dados ? { 'Content-Type': 'application/json' } : {}),
    },
    body: dados ? JSON.stringify(dados) : undefined,
  })
  if (resposta.status === 401) throw new SessaoInicialExpirada()
  const corpo = await resposta.json().catch(() => null)
  if (!resposta.ok) throw new Error(corpo?.mensagem || 'Não foi possível verificar o autenticador.')
  return corpo
}

export async function prepararTotp(sessao: SessaoLogin, signal: AbortSignal): Promise<PreparoTotp> {
  const dados: PreparoTotp | null = await requisitarTotp('preparar', sessao, signal)
  if (!dados?.fatores?.length) throw new Error('Não foi possível preparar o autenticador.')
  return dados
}

export async function verificarTotp(
  sessao: SessaoLogin,
  fator_id: string,
  codigo: string,
  signal: AbortSignal,
): Promise<SessaoLogin> {
  return serializarSessao(async () =>
    lerSessao(await requisitarTotp('verificar', sessao, signal, { fator_id, codigo })),
  )
}

// O lock também coordena abas da mesma origem para que logout, TOTP e rotação
// não sobrescrevam o cookie uns dos outros. A store deduplica chamadas na aba.
export function serializarSessao<T>(operacao: () => Promise<T>): Promise<T> {
  return globalThis.navigator?.locks?.request('krab-sessao', operacao) ?? operacao()
}

function sessaoDeMesmaOrigem() {
  return URL_API === '/api'
}

export async function renovarSessao(): Promise<SessaoLogin | null> {
  if (!sessaoDeMesmaOrigem()) return null
  const resposta = await fetch(`${URL_API}/auth/sessao`, {
    method: 'POST',
    credentials: 'same-origin',
  })
  if (resposta.status === 401) return null
  if (!resposta.ok) throw new Error('Não foi possível restaurar a sessão. Tente novamente.')
  return lerSessao(await resposta.json().catch(() => null))
}

export async function encerrarSessao(): Promise<void> {
  if (!sessaoDeMesmaOrigem()) return
  const resposta = await fetch(`${URL_API}/auth/sair`, {
    method: 'POST',
    credentials: 'same-origin',
  })
  if (!resposta.ok) throw new Error('Não foi possível encerrar a sessão. Tente novamente.')
}
