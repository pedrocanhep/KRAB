<script setup lang="ts">
import {
  alternarSinalMonetario,
  editarMoeda,
  formatarMoeda,
  lerColagemMonetaria,
} from './mascara-monetaria'

const modelo = defineModel<string>({ required: true })
const props = defineProps<{ permiteNegativo?: boolean }>()

function atualizar(campo: HTMLInputElement, decimal: string, cursor: number) {
  campo.value = formatarMoeda(decimal)
  campo.setSelectionRange(cursor, cursor)
  modelo.value = decimal
}

function aplicar(campo: HTMLInputElement, acao: Parameters<typeof editarMoeda>[3]) {
  const inicio = campo.selectionStart ?? campo.value.length
  const fim = campo.selectionEnd ?? inicio
  const resultado = editarMoeda(campo.value, inicio, fim, acao)
  if (resultado) atualizar(campo, resultado.decimal, resultado.cursor)
}

function inserirColagem(campo: HTMLInputElement, texto: string) {
  const inserir = lerColagemMonetaria(texto)
  if (inserir && (props.permiteNegativo || !inserir.startsWith('-'))) aplicar(campo, { inserir })
}

function antesDeEditar(evento: InputEvent) {
  if (!evento.cancelable || evento.isComposing) return
  const campo = evento.currentTarget as HTMLInputElement

  switch (evento.inputType) {
    case 'insertText': {
      evento.preventDefault()
      const texto = evento.data ?? ''
      if (/^\d+$/.test(texto)) aplicar(campo, { inserir: texto })
      else if (texto === '-' && props.permiteNegativo) {
        if (campo.selectionStart === 0 && campo.selectionEnd === campo.value.length) {
          aplicar(campo, { inserir: texto })
        } else {
          const decimal = alternarSinalMonetario(modelo.value)
          const cursor =
            (campo.selectionStart ?? campo.value.length) + (decimal.startsWith('-') ? 1 : -1)
          atualizar(campo, decimal, Math.max(0, cursor))
        }
      }
      break
    }
    case 'insertFromDrop':
    case 'insertReplacementText':
      evento.preventDefault()
      inserirColagem(campo, evento.dataTransfer?.getData('text/plain') ?? evento.data ?? '')
      break
    case 'deleteContentBackward':
      evento.preventDefault()
      aplicar(campo, { apagar: 'anterior' })
      break
    case 'deleteContentForward':
      evento.preventDefault()
      aplicar(campo, { apagar: 'seguinte' })
      break
    case 'deleteByCut':
    case 'deleteByDrag':
      evento.preventDefault()
      aplicar(campo, { apagar: 'selecao' })
      break
  }
}

function colar(evento: ClipboardEvent) {
  evento.preventDefault()
  inserirColagem(
    evento.currentTarget as HTMLInputElement,
    evento.clipboardData?.getData('text/plain') ?? '',
  )
}

// Cobre edições nativas cujo beforeinput não é cancelável, como preenchimento automático.
function sincronizar(evento: Event) {
  if (evento instanceof InputEvent && evento.isComposing) return
  const campo = evento.currentTarget as HTMLInputElement
  const texto = campo.value
  const cursor = campo.selectionStart ?? texto.length
  const resultado =
    /^-?[\d.,]*$/.test(texto) && (props.permiteNegativo || !texto.startsWith('-'))
      ? editarMoeda(texto, cursor, cursor, { inserir: '' })
      : undefined
  if (resultado) atualizar(campo, resultado.decimal, resultado.cursor)
  else atualizar(campo, modelo.value, cursor)
}
</script>

<template>
  <input
    type="text"
    inputmode="numeric"
    autocomplete="off"
    :value="formatarMoeda(modelo)"
    @beforeinput="antesDeEditar"
    @input="sincronizar"
    @compositionend="sincronizar"
    @paste="colar"
  />
</template>
