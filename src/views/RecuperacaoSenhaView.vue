<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import AuthLayout from '../components/auth/AuthLayout.vue'
import CampoSenha from '../components/auth/CampoSenha.vue'
import {
  confirmarTotpRecuperacao,
  LinkRecuperacaoInutilizavel,
  redefinirSenha,
  solicitarRecuperacao,
  type DesafioRecuperacao,
} from '../services/senha'
import { mensagemErro } from '../services/http'
import { useAuthStore } from '../stores/auth'

const route = useRoute()
const router = useRouter()
const auth = useAuthStore()
const redefinindo = route.path === '/redefinir-senha'
const fragmento = new URLSearchParams(route.hash.slice(1))
const token = ref(fragmento.get('token_hash') ?? '')
const email = ref('')
const senha = ref('')
const confirmacao = ref('')
const enviando = ref(false)
const erro = ref('')
const mensagem = ref('')
const desafio = ref<DesafioRecuperacao>()
const fator = ref('')
const codigo = ref('')
const campoCodigo = ref<HTMLInputElement>()
const linkUtilizavel = computed(
  () => Boolean(desafio.value) || /^[a-zA-Z0-9_-]{1,255}$/.test(token.value),
)

let controlador: AbortController | undefined
onUnmounted(() => controlador?.abort())
onMounted(() => {
  if (redefinindo && (route.hash || Object.keys(route.query).length)) {
    void router.replace({ path: '/redefinir-senha' })
  }
})

async function enviar() {
  if (enviando.value) return
  erro.value = ''
  mensagem.value = ''
  if (redefinindo && !linkUtilizavel.value) return
  if (redefinindo && senha.value !== confirmacao.value) {
    erro.value = 'As senhas não conferem.'
    return
  }
  if (
    redefinindo &&
    (senha.value.length < 8 || new TextEncoder().encode(senha.value).length > 72)
  ) {
    erro.value = 'A senha deve ter pelo menos 8 caracteres e ocupar até 72 bytes.'
    return
  }
  if (desafio.value && !/^\d{6}$/.test(codigo.value)) {
    erro.value = 'Digite os seis dígitos do seu autenticador.'
    return
  }
  enviando.value = true
  let focarCodigo = false
  const requisicao = new AbortController()
  controlador = requisicao
  try {
    if (redefinindo) {
      if (desafio.value) {
        await confirmarTotpRecuperacao(
          {
            desafio: desafio.value.desafio,
            fator_id: fator.value,
            codigo: codigo.value,
            password: senha.value,
            confirmar_senha: confirmacao.value,
          },
          requisicao.signal,
        )
      } else {
        const segundaEtapa = await redefinirSenha(
          token.value,
          senha.value,
          confirmacao.value,
          requisicao.signal,
        )
        if (requisicao.signal.aborted) return
        if (segundaEtapa) {
          desafio.value = segundaEtapa
          fator.value = segundaEtapa.fatores[0]?.id ?? ''
          token.value = ''
          focarCodigo = true
          return
        }
      }
      if (requisicao.signal.aborted) return
      token.value = senha.value = confirmacao.value = codigo.value = ''
      desafio.value = undefined
      // A mudança de senha termina no login, inclusive se outra sessão estava aberta.
      await auth.sair().catch(() => auth.invalidarToken())
      await router.replace({ path: '/login', query: { senha: 'alterada' } })
    } else {
      mensagem.value = await solicitarRecuperacao(email.value, requisicao.signal)
    }
  } catch (falha) {
    if (requisicao.signal.aborted) return
    if (falha instanceof LinkRecuperacaoInutilizavel) {
      desafio.value = undefined
      token.value = senha.value = confirmacao.value = ''
    }
    codigo.value = ''
    focarCodigo = Boolean(desafio.value)
    erro.value = mensagemErro(falha)
  } finally {
    enviando.value = false
    if (focarCodigo) {
      await nextTick()
      campoCodigo.value?.focus()
    }
  }
}
</script>

<template>
  <AuthLayout
    :titulo="redefinindo ? 'Redefinir senha' : 'Esqueci minha senha'"
    :descricao="
      desafio
        ? 'Confirme a mudança com o autenticador já cadastrado.'
        : redefinindo
          ? 'Informe e confirme sua nova senha.'
          : 'Informe o e-mail usado no cadastro.'
    "
  >
    <form
      v-if="!redefinindo || linkUtilizavel"
      class="auth-form"
      :aria-busy="enviando"
      @submit.prevent="enviar"
    >
      <fieldset :disabled="enviando">
        <template v-if="redefinindo">
          <CampoSenha
            id="senha-nova"
            v-model="senha"
            label="Nova senha"
            autocomplete="new-password"
          />
          <CampoSenha
            id="senha-confirmacao"
            v-model="confirmacao"
            label="Confirme a nova senha"
            autocomplete="new-password"
          />
          <template v-if="desafio">
            <div v-if="desafio.fatores.length > 1" class="auth-field">
              <label for="recuperacao-fator">Autenticador</label>
              <select id="recuperacao-fator" v-model="fator">
                <option v-for="item in desafio.fatores" :key="item.id" :value="item.id">
                  {{ item.nome || 'Autenticador' }}
                </option>
              </select>
            </div>
            <div class="auth-field">
              <label for="recuperacao-totp">Código de seis dígitos</label>
              <input
                id="recuperacao-totp"
                ref="campoCodigo"
                v-model="codigo"
                inputmode="numeric"
                autocomplete="one-time-code"
                maxlength="6"
                required
              />
            </div>
          </template>
        </template>
        <div v-else class="auth-field">
          <label for="email-recuperacao">E-mail</label>
          <input
            id="email-recuperacao"
            v-model="email"
            type="email"
            autocomplete="email"
            maxlength="254"
            required
          />
        </div>
        <button class="auth-primary" type="submit">
          {{
            enviando
              ? 'Aguarde…'
              : desafio
                ? 'Confirmar e salvar nova senha'
                : redefinindo
                  ? 'Salvar nova senha'
                  : 'Enviar link de recuperação'
          }}
        </button>
      </fieldset>
    </form>
    <p v-if="erro" class="auth-field-error" role="alert">{{ erro }}</p>
    <p v-if="mensagem" class="auth-resend-note" role="status">{{ mensagem }}</p>
    <div v-if="redefinindo && !linkUtilizavel">
      <p v-if="!erro" role="alert">Link inválido ou expirado.</p>
      <RouterLink class="auth-link" to="/esqueci-senha">Solicitar um novo link</RouterLink>
    </div>
    <template #footer>
      <RouterLink class="auth-link" to="/login">Voltar para o login</RouterLink>
    </template>
  </AuthLayout>
</template>
