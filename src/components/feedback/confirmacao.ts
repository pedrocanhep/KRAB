import { shallowRef } from 'vue'

interface Confirmacao {
  titulo: string
  mensagem: string
  acao: string
}

const pedido = shallowRef<(Confirmacao & { resolver: (confirmado: boolean) => void }) | null>(null)

export const confirmacaoAtual = pedido

export function confirmar(opcoes: Confirmacao): Promise<boolean> {
  if (pedido.value) return Promise.resolve(false)
  return new Promise((resolver) => {
    pedido.value = { ...opcoes, resolver }
  })
}

export function concluirConfirmacao(confirmado: boolean) {
  const atual = pedido.value
  pedido.value = null
  atual?.resolver(confirmado)
}
