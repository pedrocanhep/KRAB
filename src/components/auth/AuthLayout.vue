<script setup lang="ts">
import { computed, nextTick, onMounted, ref, useId, watch } from 'vue'
import imagemLogin from '../../../midia/imagem-tela-login.jpg'
import logo from '../../../midia/logo-krab-png.png'
import logoClara from '../../../midia/logo-completa-cor-principal.png'
import { useTemaStore } from '../../stores/tema'
import '../../assets/auth.css'

const tema = useTemaStore()
const logoAtual = computed(() => (tema.atual === 'light' ? logoClara : logo))
const props = withDefaults(
  defineProps<{ titulo: string; descricao: string; etapa?: string; split?: boolean }>(),
  { etapa: 'SEU CONTROLE FINANCEIRO' },
)
const tituloId = useId()
const cabecalho = ref<HTMLElement>()
onMounted(() => cabecalho.value?.focus())
watch(
  () => props.titulo,
  async () => {
    await nextTick()
    cabecalho.value?.focus()
  },
)
</script>
<template>
  <main class="auth-shell" :class="{ 'auth-shell--split': split }">
    <div :class="split ? 'auth-split' : 'auth-frame'">
      <aside class="auth-brand" aria-label="KRAB — Keep Resources Always Balanced">
        <img v-if="split" class="auth-brand-image" :src="imagemLogin" alt="" />
        <img class="auth-logo" :src="logoAtual" alt="KRAB" />
        <p class="auth-brand-message">Mantenha os recursos sempre equilibrados.</p>
      </aside>
      <section :class="split ? 'auth-split-content' : 'auth-card'" :aria-labelledby="tituloId">
        <img v-if="split" class="auth-logo auth-mobile-logo" :src="logoAtual" alt="KRAB" />
        <header class="auth-card-heading">
          <p class="auth-eyebrow">{{ etapa }}</p>
          <h1 ref="cabecalho" :id="tituloId" tabindex="-1">{{ titulo }}</h1>
          <p v-if="descricao">{{ descricao }}</p>
        </header>
        <slot />
        <footer v-if="$slots.footer" class="auth-card-footer"><slot name="footer" /></footer>
      </section>
    </div>
  </main>
</template>
