import { ref } from 'vue'
import { defineStore } from 'pinia'

function nivelAal2(token: string): boolean {
  try {
    const payload = token.split('.')[1]
    return Boolean(
      payload && JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/')))?.aal === 'aal2',
    )
  } catch {
    return false
  }
}

export const useAuthStore = defineStore('auth', () => {
  // Estado compartilhado apenas em memória: recarregar a página exige novo login.
  // Não guardamos senha nem refresh token e não usamos armazenamento do navegador.
  const accessToken = ref('')
  const expiresAt = ref(0)

  function definirSessao(token: string, validade: number) {
    if (!nivelAal2(token) || !Number.isFinite(validade) || validade * 1000 <= Date.now()) {
      throw new Error('Não foi possível confirmar a verificação em duas etapas.')
    }
    accessToken.value = token
    expiresAt.value = validade
  }

  function invalidarToken() {
    accessToken.value = ''
    expiresAt.value = 0
  }

  function obterToken(): string {
    // A checagem local evita enviar token vencido; a API continua sendo a autoridade.
    if (!nivelAal2(accessToken.value) || Date.now() >= expiresAt.value * 1000) {
      invalidarToken()
      throw new Error('Sessão ausente ou expirada. Entre novamente em /login.')
    }
    return accessToken.value
  }

  return { accessToken, expiresAt, definirSessao, invalidarToken, obterToken }
})
