<script setup lang="ts">
import { ref } from 'vue'
import { RouterLink } from 'vue-router'
import { pagarDespesa, type Despesa, type ResultadoDespesa } from '../../services/despesas'
import { confirmar } from '../feedback/confirmacao'
import { dataFinanceira, moeda } from '../../services/dashboard'
import { erroDataLancamento, limitesDataLancamento } from '../../services/datas-lancamento'
import { mensagemErro } from '../../services/http'
import { useAuthStore } from '../../stores/auth'
const props = defineProps<{ despesa: Despesa }>()
const emit = defineEmits<{ ocupado: [valor: boolean]; salvo: [resultado: ResultadoDespesa] }>()
const auth = useAuthStore()
const limites = ref(limitesDataLancamento('pagamento'))
const data = ref(limites.value.maxima)
function atualizarLimites() {
  limites.value = limitesDataLancamento('pagamento')
}
function usarHoje() {
  atualizarLimites()
  data.value = limites.value.maxima
}
const enviando = ref(false)
const erro = ref('')
async function pagar() {
  if (enviando.value) return
  erro.value = ''
  atualizarLimites()
  const mensagem = erroDataLancamento(data.value, 'pagamento', limites.value)
  if (mensagem) {
    erro.value = mensagem
    return
  }
  if (
    !(await confirmar({
      titulo: 'Confirmar pagamento?',
      mensagem: `Registrar o pagamento integral de ${moeda(props.despesa.valor)} em ${dataFinanceira(data.value)}?`,
      acao: 'Registrar pagamento',
    }))
  )
    return
  enviando.value = true
  emit('ocupado', true)
  try {
    const resultado = await pagarDespesa(props.despesa.id, await auth.obterToken(), data.value)
    emit('salvo', resultado)
  } catch (falha) {
    erro.value = mensagemErro(falha)
  } finally {
    enviando.value = false
    emit('ocupado', false)
  }
}
</script>
<template>
  <form class="cadastro-form" novalidate @submit.prevent="pagar">
    <p>{{ despesa.descricao }} — {{ moeda(despesa.valor) }}</p>
    <fieldset :disabled="enviando">
      <label
        >Data do pagamento<input
          v-model="data"
          type="date"
          :min="limites.minima"
          :max="limites.maxima"
          required
          @focus="atualizarLimites"
      /></label>
      <button type="button" class="retry" @click="usarHoje">Usar hoje</button>
      <button class="submit-button" :disabled="!auth.accessToken">
        {{ enviando ? 'Registrando…' : 'Confirmar pagamento' }}
      </button>
    </fieldset>
    <p v-if="erro" class="form-error" role="alert">{{ erro }}</p>
    <RouterLink v-if="!auth.accessToken" to="/login">Entrar novamente</RouterLink>
  </form>
</template>
