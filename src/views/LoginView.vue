<script setup lang="ts">
import { nextTick, onBeforeUnmount, reactive, ref } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import AuthLayout from '../components/auth/AuthLayout.vue'
import CampoSenha from '../components/auth/CampoSenha.vue'
import {
  fazerLogin,
  prepararTotp,
  verificarTotp,
  SessaoInicialExpirada,
  type PreparoTotp,
  type SessaoLogin,
} from '../services/auth'
import { mensagemErro } from '../services/http'
import { useAuthStore } from '../stores/auth'
import { useNotificacoesStore } from '../stores/notificacoes'

const email = ref('')
const senha = ref('')
const entrando = ref(false)
const sessaoInicial = ref<SessaoLogin>()
const preparo = ref<PreparoTotp>()
const fator = ref('')
const codigo = ref('')
const erroTotp = ref('')
const erroLogin = ref('')
const mensagemCopia = ref('')

async function copiarChaveTotp() {
  const chave = preparo.value?.secret
  if (!chave) return

  try {
    await navigator.clipboard.writeText(chave)
    mensagemCopia.value = 'Chave copiada!'
  } catch {
    mensagemCopia.value = 'Selecione e copie a chave manualmente.'
  }
}
function voltarAoLogin(mensagem = '') {
  sessaoInicial.value = undefined
  preparo.value = undefined
  mensagemCopia.value = ''
  fator.value = codigo.value = ''
  erroTotp.value = mensagem
}
async function etapaTotp() {
  const sessao = sessaoInicial.value
  if (!sessao || entrando.value) return
  const preparar = !preparo.value
  if (!preparar && !/^\d{6}$/.test(codigo.value)) {
    erroTotp.value = 'Digite os seis dígitos do seu autenticador.'
    return
  }
  erroTotp.value = ''
  entrando.value = true
  controlador = new AbortController()
  try {
    if (preparar) {
      const dados = await prepararTotp(sessao, controlador.signal)
      if (!ativo) return
      preparo.value = dados
      fator.value = dados.fatores[0]?.id ?? ''
    } else {
      const confirmada = await verificarTotp(sessao, fator.value, codigo.value, controlador.signal)
      if (!ativo) return
      auth.definirSessao(confirmada.access_token, confirmada.expires_at)
      voltarAoLogin()
      await router.replace('/')
    }
  } catch (falha) {
    if (!ativo) return
    if (falha instanceof SessaoInicialExpirada) {
      voltarAoLogin('A sessão expirou. Entre novamente com seu e-mail e senha.')
    } else {
      erroTotp.value = mensagemErro(falha)
      codigo.value = ''
    }
  } finally {
    if (ativo) entrando.value = false
  }
}

const erros = reactive({ email: '', senha: '' })
const formulario = ref<HTMLFormElement>()
const auth = useAuthStore()
const router = useRouter()
const route = useRoute()
const notificacoes = useNotificacoesStore()
let erroId: number | undefined
let controlador: AbortController | undefined
let ativo = true
function validar(campo: 'email' | 'senha') {
  if (campo === 'email')
    erros.email = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.value.trim())
      ? ''
      : 'Informe um e-mail válido.'
  else erros.senha = senha.value.length ? '' : 'Digite sua senha.'
}
function limparErro() {
  if (erroId !== undefined) notificacoes.remover(erroId)
  erroId = undefined
  erroLogin.value = ''
}
function editar(campo: 'email' | 'senha') {
  limparErro()
  if (erros[campo]) validar(campo)
}
async function entrar() {
  if (entrando.value) return
  limparErro()
  validar('email')
  validar('senha')
  if (erros.email || erros.senha) {
    erroId = notificacoes.adicionar({
      grupo: 'autenticacao',
      tipo: 'aviso',
      titulo: 'Confira seus dados',
      mensagem: 'Preencha os campos destacados para entrar.',
    })
    await nextTick()
    formulario.value?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus()
    return
  }
  entrando.value = true
  controlador = new AbortController()
  try {
    const sessao = await fazerLogin(email.value.trim(), senha.value, controlador.signal)
    if (!ativo) return
    sessaoInicial.value = sessao
    senha.value = ''
  } catch (falha) {
    if (!ativo || (falha instanceof Error && falha.name === 'AbortError')) return
    erroLogin.value = mensagemErro(falha)
    erroId = notificacoes.adicionar({
      grupo: 'autenticacao',
      tipo: 'erro',
      titulo: 'Não foi possível entrar',
      mensagem: erroLogin.value,
    })
  } finally {
    if (ativo) entrando.value = false
  }
  if (sessaoInicial.value) await etapaTotp()
}
onBeforeUnmount(() => {
  ativo = false
  controlador?.abort()
  senha.value = ''
  voltarAoLogin()
  limparErro()
})
</script>
<template>
  <AuthLayout
    :titulo="sessaoInicial ? 'VERIFICAÇÃO EM DUAS ETAPAS' : 'ENTRAR'"
    descricao=""
    etapa="ACESSAR SUA CONTA"
    split
  >
    <p v-if="erroTotp || erroLogin" class="form-error" role="alert">{{ erroTotp || erroLogin }}</p>
    <form v-if="sessaoInicial" class="auth-form" :aria-busy="entrando" @submit.prevent="etapaTotp">
      <fieldset :disabled="entrando">
        <template v-if="preparo">
          <div v-if="preparo.qr_code" class="auth-field">
            <p class="auth-totp-instructions">
              Escaneie o QR Code no aplicativo autenticador. Depois, digite o código exibido nele.
            </p>
            <img
              class="auth-qr"
              :src="preparo.qr_code"
              alt="QR Code para cadastrar o KRAB no autenticador"
              width="190"
              height="190"
            />
          </div>
          <p v-else class="auth-totp-instructions">
            Abra seu aplicativo autenticador e digite o código do KRAB.
          </p>
          <div v-if="preparo.secret" class="auth-field">
            <details class="auth-manual-totp">
              <summary>Não consegue escanear o QR Code?</summary>
              <p class="auth-totp-instructions">
                No autenticador, adicione uma conta manualmente. Use o nome KRAB, a chave abaixo e
                selecione a opção baseada em tempo (TOTP).
              </p>
              <label for="totp-secret">Chave de configuração</label>
              <input
                id="totp-secret"
                :value="preparo.secret"
                type="text"
                readonly
                autocomplete="off"
                spellcheck="false"
                @focus="($event.target as HTMLInputElement).select()"
              />
              <button class="auth-secondary" type="button" @click="copiarChaveTotp">
                Copiar chave
              </button>
              <p role="status">{{ mensagemCopia }}</p>
              <p class="auth-totp-instructions">Não compartilhe esta chave com ninguém.</p>
            </details>
          </div>
          <div v-if="preparo.fatores.length > 1" class="auth-field">
            <label for="totp-fator">Autenticador</label>
            <select id="totp-fator" v-model="fator">
              <option v-for="(item, indice) in preparo.fatores" :key="item.id" :value="item.id">
                {{ item.nome || `Autenticador ${indice + 1}` }}
              </option>
            </select>
          </div>
          <div class="auth-field">
            <label for="totp-codigo">Código de seis dígitos</label>
            <input
              id="totp-codigo"
              class="auth-totp-code"
              :aria-invalid="Boolean(erroTotp)"
              v-model="codigo"
              type="text"
              inputmode="numeric"
              autocomplete="one-time-code"
              maxlength="6"
              pattern="[0-9]{6}"
              required
            />
          </div>
        </template>
        <div class="auth-totp-actions">
          <button class="auth-primary" type="submit">
            {{ entrando ? 'Aguarde…' : preparo ? 'Confirmar código' : 'Preparar autenticador' }}
          </button>
          <button class="auth-secondary" type="button" @click="voltarAoLogin()">
            Voltar ao login
          </button>
        </div>
      </fieldset>
    </form>
    <form
      v-else
      ref="formulario"
      class="auth-form"
      novalidate
      :aria-busy="entrando"
      @submit.prevent="entrar"
    >
      <fieldset :disabled="entrando">
        <div class="auth-field" :class="{ 'has-error': erros.email }">
          <label for="email">E-mail</label
          ><input
            id="email"
            v-model="email"
            type="email"
            autocomplete="username"
            inputmode="email"
            autocapitalize="none"
            spellcheck="false"
            placeholder="voce@exemplo.com"
            maxlength="254"
            required
            :aria-invalid="Boolean(erros.email)"
            :aria-describedby="erros.email ? 'email-erro' : undefined"
            @blur="validar('email')"
            @input="editar('email')"
          />
          <p v-if="erros.email" id="email-erro" class="auth-field-error">{{ erros.email }}</p>
        </div>
        <CampoSenha
          id="senha"
          v-model="senha"
          label="Senha"
          :erro="erros.senha"
          @blur="validar('senha')"
          @editar="editar('senha')"
        />
        <button class="auth-primary" type="submit" :disabled="entrando" :aria-busy="entrando">
          <span v-if="entrando" class="auth-spinner" aria-hidden="true"></span
          >{{ entrando ? 'Entrando…' : 'Entrar na minha conta'
          }}<svg
            v-if="!entrando"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="1.8"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <path d="M5 12h14m-5-5 5 5-5 5" />
          </svg>
        </button>
      </fieldset>
    </form>
    <p
      v-if="!sessaoInicial && route.query.senha === 'alterada'"
      class="auth-resend-note"
      role="status"
    >
      Senha alterada. Entre com a nova senha.
    </p>
    <p
      v-if="!sessaoInicial && route.query.sessao === 'indisponivel'"
      class="auth-field-error"
      role="status"
    >
      Não foi possível restaurar a sessão. Tente atualizar a página ou entrar novamente.
    </p>
    <div v-if="!sessaoInicial" class="auth-link-row">
      <RouterLink class="auth-link" to="/esqueci-senha">Esqueci minha senha</RouterLink>
    </div>
    <template v-if="!sessaoInicial" #footer>
      <p>
        Ainda não tem uma conta?
        <RouterLink class="auth-link" to="/cadastro">Criar conta</RouterLink>
      </p>
    </template>
  </AuthLayout>
</template>

<style scoped>
.auth-qr {
  display: block;
  max-width: 100%;
  object-fit: contain;
  margin: 12px auto 0;
  border: 1px solid var(--border-strong);
  border-radius: 12px;
  padding: 8px;
  background: white;
}

.auth-manual-totp {
  display: grid;
  gap: 10px;
}

.auth-manual-totp summary {
  cursor: pointer;
  font-weight: 600;
}

.auth-manual-totp input {
  width: 100%;
  font-family: monospace;
  box-sizing: border-box;
}

.auth-manual-totp button {
  width: 100%;
  margin-top: 8px;
}
</style>
