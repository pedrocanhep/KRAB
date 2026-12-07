<script setup lang="ts">
import { computed, ref, onMounted } from 'vue'
import { RouterLink } from 'vue-router'
import { useAuthStore } from '../../stores/auth'
import { criarDespesa, editarDespesa, type Despesa } from '../../services/despesas'
import { criarReceita, editarReceita, type Receita } from '../../services/receitas'
import { mensagemErro } from '../../services/http'
import { erroDataLancamento, limitesDataLancamento } from '../../services/datas-lancamento'
import { criarTentativaIdempotente } from '../../services/idempotencia'
import CampoMonetario from './CampoMonetario.vue'

import { todasContas, type Conta } from '../../services/contas'

const props = defineProps<{
  tipo: 'receita' | 'despesa'
  registro?: Receita | Despesa
  contaInicial?: string
}>()
const emit = defineEmits<{ salvo: []; pronto: []; ocupado: [valor: boolean] }>()
const auth = useAuthStore()
const contas = ref<Conta[]>([])
const contaId = ref(props.registro?.conta_id ?? '')
const carregandoContas = ref(true)
const erroContas = ref('')
async function carregarContas() {
  carregandoContas.value = true
  erroContas.value = ''
  try {
    contas.value = await todasContas(await auth.obterToken(), 'todas')
    if (!props.registro && !contaId.value) {
      const ativa = contas.value.find((c) => c.id === props.contaInicial && !c.deleted_at)
      contaId.value =
        ativa?.id ?? (props.contaInicial ? '' : (contas.value.find((c) => !c.deleted_at)?.id ?? ''))
    }
  } catch (falha) {
    erroContas.value = mensagemErro(falha)
  } finally {
    carregandoContas.value = false
    emit('pronto')
  }
}
onMounted(carregarContas)
const descricao = ref(props.registro?.descricao ?? '')
const valor = ref(props.registro?.valor.toFixed(2) ?? '')
const dataOriginal = props.registro
  ? 'data_vencimento' in props.registro
    ? props.registro.data_vencimento
    : props.registro.data_recebimento
  : ''
const data = ref(dataOriginal)
const tipoData = props.tipo === 'receita' ? 'recebimento' : 'vencimento'
const limites = ref(limitesDataLancamento(tipoData))
function atualizarLimites() {
  limites.value = limitesDataLancamento(tipoData)
}
const categoria = ref(props.registro?.categoria ?? '')
const enviando = ref(false)
const erro = ref('')
const sucesso = ref('')
const valores = () =>
  JSON.stringify([contaId.value, descricao.value, valor.value, data.value, categoria.value])
const original = valores()
const alterado = computed(() =>
  props.registro
    ? valores() !== original
    : Boolean(descricao.value || valor.value || data.value || categoria.value),
)
const contaOriginalExcluida = computed(() =>
  Boolean(
    props.registro && contas.value.find((c) => c.id === props.registro?.conta_id)?.deleted_at,
  ),
)
const contasDisponiveis = computed(() =>
  contas.value.filter((c) => !c.deleted_at || c.id === props.registro?.conta_id),
)
const formularioBloqueado = computed(
  () =>
    enviando.value ||
    carregandoContas.value ||
    Boolean(erroContas.value) ||
    !contasDisponiveis.value.length ||
    (contaOriginalExcluida.value && props.tipo === 'despesa'),
)
const tentativa = criarTentativaIdempotente()
const bloquearConta = computed(() =>
  Boolean(
    props.registro &&
    (props.tipo === 'receita' || ('status' in props.registro && props.registro.status === 'paga')),
  ),
)
defineExpose({ alterado, enviando })

// Cadastro e edição usam os mesmos campos e os contratos existentes da API.
async function salvar(evento: SubmitEvent) {
  if (formularioBloqueado.value) return
  erro.value = ''
  sucesso.value = ''
  atualizarLimites()
  const mudouData = data.value !== dataOriginal
  const mensagemData =
    !props.registro || mudouData
      ? erroDataLancamento(data.value, tipoData, limites.value)
      : undefined
  if (mensagemData) {
    erro.value = mensagemData
    return
  }
  // O calendário segue restrito mesmo com uma data histórica intacta. Os demais campos
  // conservam a validação nativa, sem deixar o intervalo do calendário bloquear a edição.
  const form = evento.currentTarget as HTMLFormElement
  for (const campo of Array.from(form.elements)) {
    if (
      (campo instanceof HTMLInputElement || campo instanceof HTMLSelectElement) &&
      campo.type !== 'date' &&
      !campo.reportValidity()
    )
      return
  }
  enviando.value = true
  emit('ocupado', true)
  try {
    const decimal = valor.value
    if (!/^\d{1,12}(\.\d{1,2})?$/.test(decimal) || Number(decimal) <= 0) {
      throw new Error('Informe um valor maior que zero, com até duas casas decimais.')
    }
    if (contaOriginalExcluida.value && props.registro && Number(decimal) !== props.registro.valor)
      throw new Error('Restaure a conta antes de alterar o valor da receita.')
    const token = await auth.obterToken()
    if (!contaId.value) throw new Error('Cadastre uma conta antes de registrar o lançamento.')
    const campos = {
      conta_id: contaId.value,
      descricao: descricao.value.trim(),
      valor: decimal,
      categoria: categoria.value.trim(),
    }
    const { conta_id: conta, ...editaveis } = campos
    if (props.tipo === 'despesa') {
      if (props.registro) {
        const podeTrocar = 'status' in props.registro && props.registro.status === 'pendente'
        await editarDespesa(
          props.registro.id,
          {
            ...editaveis,
            ...(mudouData ? { data_vencimento: data.value } : {}),
            ...(podeTrocar ? { conta_id: conta } : {}),
          },
          token,
        )
      } else {
        const criacao = { ...editaveis, conta_id: conta, data_vencimento: data.value }
        await criarDespesa(criacao, token, tentativa.chavePara(criacao))
      }
      sucesso.value = props.registro
        ? 'Despesa atualizada com sucesso.'
        : 'Despesa cadastrada. O saldo será atualizado após o pagamento.'
    } else {
      if (props.registro) {
        await editarReceita(
          props.registro.id,
          { ...editaveis, ...(mudouData ? { data_recebimento: data.value } : {}) },
          token,
        )
      } else {
        const criacao = { ...editaveis, conta_id: conta, data_recebimento: data.value }
        await criarReceita(criacao, token, tentativa.chavePara(criacao))
      }
      sucesso.value = props.registro
        ? 'Receita atualizada com sucesso.'
        : 'Receita cadastrada com sucesso.'
    }
    // Só descartamos campos após confirmação do POST. A view atualiza o GET
    // separadamente, para uma falha de leitura não parecer falha no cadastro.
    tentativa.concluir()
    if (!props.registro) descricao.value = valor.value = data.value = categoria.value = ''
    emit('salvo')
  } catch (falha) {
    erro.value = mensagemErro(falha)
  } finally {
    enviando.value = false
    emit('ocupado', false)
  }
}
</script>

<template>
  <form class="cadastro-form" novalidate @submit.prevent="salvar">
    <p v-if="carregandoContas" role="status">Carregando contas…</p>
    <div v-else-if="erroContas" class="form-error" role="alert">
      <p>{{ erroContas }}</p>
      <button type="button" class="retry" @click="carregarContas">Tentar novamente</button>
    </div>
    <section v-else-if="!contasDisponiveis.length" class="account-empty">
      <h3>Cadastre uma conta ou caixa</h3>
      <p>Você precisa de uma conta ativa para registrar este lançamento.</p>
      <RouterLink :to="{ path: '/', query: { cadastro: 'banco' } }"
        >Cadastrar conta ou caixa</RouterLink
      >
    </section>
    <p v-if="contaOriginalExcluida" class="form-error">
      {{
        tipo === 'receita'
          ? 'Conta excluída: é possível corrigir os dados da receita sem mudar o valor. Restaure a conta para alterar o saldo.'
          : 'Restaure a conta em Contas e caixas antes de alterar este lançamento.'
      }}
    </p>
    <fieldset :disabled="formularioBloqueado">
      <label
        >Conta<select v-model="contaId" required :disabled="bloquearConta">
          <option value="" disabled>Selecione uma conta ativa</option>
          <option
            v-for="conta in contasDisponiveis"
            :key="conta.id"
            :value="conta.id"
            :disabled="Boolean(conta.deleted_at)"
          >
            {{ conta.nome }}{{ conta.deleted_at ? ' (excluída)' : '' }}
          </option>
        </select></label
      >
      <label
        >Descrição<input
          v-model="descricao"
          data-foco-edicao
          required
          maxlength="100"
          autocomplete="off"
          placeholder="Ex.: serviços do mês"
      /></label>
      <label
        >Valor (R$)<CampoMonetario
          v-model="valor"
          :disabled="contaOriginalExcluida"
          required
          placeholder="0,00"
      /></label>
      <label
        >{{ tipo === 'despesa' ? 'Vencimento' : 'Data de recebimento'
        }}<input
          v-model="data"
          required
          type="date"
          :min="limites.minima"
          :max="limites.maxima"
          @focus="atualizarLimites"
      /></label>
      <label
        >Categoria<input v-model="categoria" required maxlength="50" placeholder="Ex.: serviços"
      /></label>
      <button class="submit-button" :disabled="formularioBloqueado || !auth.accessToken">
        {{ enviando ? 'Salvando…' : registro ? 'Salvar alterações' : `Cadastrar ${tipo}` }}
      </button>
    </fieldset>
    <p v-if="erro" class="form-error" role="alert">{{ erro }}</p>
    <p v-if="sucesso" class="form-success" role="status">{{ sucesso }}</p>
    <RouterLink v-if="!auth.accessToken" to="/login">Entrar novamente</RouterLink>
  </form>
</template>

<style scoped>
@import '../../assets/forms.css';
</style>
