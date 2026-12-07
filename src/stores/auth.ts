import { ref } from 'vue'
import { defineStore } from 'pinia'
import {
  encerrarSessao,
  renovarSessao,
  serializarSessao,
  type SessaoLogin,
} from '../services/auth.ts'

function claimsSessao(token: string): { aal?: string; sub?: string; session_id?: string } {
  try {
    const payload = token.split('.')[1]
    return payload ? (JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/'))) ?? {}) : {}
  } catch {
    return {}
  }
}

export const useAuthStore = defineStore('auth', () => {
  const accessToken = ref('')
  const expiresAt = ref(0)
  let restauracaoConcluida = false
  let renovacao: Promise<void> | undefined
  let versao = 0
  const eventos =
    typeof window !== 'undefined' && typeof BroadcastChannel !== 'undefined'
      ? new BroadcastChannel('krab-sessao')
      : undefined

  function aplicarSessao(token: string, validade: number) {
    if (
      claimsSessao(token).aal !== 'aal2' ||
      !Number.isFinite(validade) ||
      validade * 1000 <= Date.now()
    ) {
      throw new Error('Não foi possível confirmar a verificação em duas etapas.')
    }
    accessToken.value = token
    expiresAt.value = validade
    restauracaoConcluida = true
  }

  function definirSessao(token: string, validade: number) {
    aplicarSessao(token, validade)
    versao++
    eventos?.postMessage('sessao-alterada')
  }

  function invalidarToken(token?: string) {
    if (token !== undefined && token !== accessToken.value) return
    versao++
    restauracaoConcluida = true
    accessToken.value = ''
    expiresAt.value = 0
  }

  // Uma aba autenticada pode ter formulários de outra conta de usuário abertos.
  // Ao mudar de sessão em outra aba, descarte o estado que dependia dela.
  eventos?.addEventListener('message', (evento) => {
    if (evento.data !== 'sessao-alterada' || !accessToken.value) return
    invalidarToken()
    window.location.reload()
  })

  function restaurar(): Promise<void> {
    if (renovacao) return renovacao
    if (accessToken.value && expiresAt.value * 1000 > Date.now() + 30_000) return Promise.resolve()
    if (!accessToken.value && restauracaoConcluida) return Promise.resolve()

    const inicial = versao
    const anterior = claimsSessao(accessToken.value)
    renovacao = serializarSessao(async () => {
      if (inicial !== versao) return
      const nova: SessaoLogin | null = await renovarSessao()
      if (inicial !== versao) return
      if (!nova) {
        invalidarToken()
        return
      }
      const atual = claimsSessao(nova.access_token)
      if (
        accessToken.value &&
        (anterior.sub !== atual.sub || anterior.session_id !== atual.session_id)
      ) {
        invalidarToken()
        throw new Error('A sessão mudou em outra aba. Entre novamente para continuar.')
      }
      aplicarSessao(nova.access_token, nova.expires_at)
    }).finally(() => {
      renovacao = undefined
    })
    return renovacao
  }

  async function obterToken(): Promise<string> {
    await restaurar()
    if (!accessToken.value || Date.now() >= expiresAt.value * 1000) {
      invalidarToken()
      throw new Error('Sessão ausente ou expirada. Entre novamente em /login.')
    }
    return accessToken.value
  }

  async function sair() {
    await serializarSessao(async () => {
      await encerrarSessao()
      invalidarToken()
      eventos?.postMessage('sessao-alterada')
    })
  }

  return { accessToken, expiresAt, definirSessao, invalidarToken, obterToken, restaurar, sair }
})
