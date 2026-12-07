<script setup lang="ts">
import { ref, useId, watch } from 'vue'
import { confirmacaoAtual, concluirConfirmacao } from './confirmacao'

const modal = ref<HTMLDialogElement>()
const cancelar = ref<HTMLButtonElement>()
const aceitar = ref<HTMLButtonElement>()
const tituloId = useId()
const mensagemId = useId()

watch(
  confirmacaoAtual,
  (pedido) => {
    if (pedido) {
      modal.value?.showModal()
      cancelar.value?.focus({ preventScroll: true })
    } else {
      modal.value?.close()
    }
  },
  { flush: 'post' },
)

function manterFoco(evento: KeyboardEvent) {
  if (evento.key !== 'Tab') return
  const ultimoNaDirecao = evento.shiftKey ? cancelar.value : aceitar.value
  if (document.activeElement === ultimoNaDirecao) {
    evento.preventDefault()
    const primeiroNaDirecao = evento.shiftKey ? aceitar.value : cancelar.value
    primeiroNaDirecao?.focus()
  }
}

function fechar(confirmado: boolean) {
  modal.value?.close()
  concluirConfirmacao(confirmado)
}
</script>

<template>
  <dialog
    ref="modal"
    class="confirmacao"
    :aria-labelledby="tituloId"
    :aria-describedby="mensagemId"
    @keydown.stop="manterFoco"
    @cancel.prevent="fechar(false)"
  >
    <template v-if="confirmacaoAtual">
      <h2 :id="tituloId">{{ confirmacaoAtual.titulo }}</h2>
      <p :id="mensagemId">{{ confirmacaoAtual.mensagem }}</p>
      <div class="confirmacao-acoes">
        <button ref="cancelar" type="button" @click="fechar(false)">Cancelar</button>
        <button ref="aceitar" class="confirmacao-primaria" type="button" @click="fechar(true)">
          {{ confirmacaoAtual.acao }}
        </button>
      </div>
    </template>
  </dialog>
</template>

<style scoped>
.confirmacao {
  box-sizing: border-box;
  width: min(28rem, calc(100% - 2rem));
  max-height: calc(100% - 2rem);
  padding: 1.25rem;
  border: 1px solid var(--border-strong);
  border-radius: 1rem;
  background: var(--surface);
  color: var(--text);
}
.confirmacao::backdrop {
  background: var(--overlay);
}
.confirmacao h2 {
  margin: 0;
}
.confirmacao p {
  color: var(--muted);
}
.confirmacao-acoes {
  display: flex;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: 0.75rem;
}
.confirmacao button {
  padding: 0.625rem 1rem;
  border: 1px solid var(--border-strong);
  border-radius: 0.5rem;
  background: var(--surface-soft);
  color: var(--text);
  font: inherit;
  cursor: pointer;
}
.confirmacao button:focus-visible {
  outline: 2px solid var(--focus);
  outline-offset: 2px;
}
.confirmacao .confirmacao-primaria {
  background: var(--action);
  color: var(--on-accent);
  font-weight: 700;
}
</style>
