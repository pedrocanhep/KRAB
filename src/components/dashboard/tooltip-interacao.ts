import type { ObjectDirective } from 'vue'

export const vTooltipInteracao: ObjectDirective<HTMLElement> = {
  mounted(elemento) {
    const ocultar = () => {
      elemento.dataset.tooltipOculto = ''
    }
    elemento.addEventListener('pointerenter', (evento) => {
      if (evento.pointerType === 'mouse') elemento.dataset.tooltipMouse = ''
    })
    elemento.addEventListener('pointerleave', () => {
      delete elemento.dataset.tooltipMouse
      delete elemento.dataset.tooltipOculto
    })
    elemento.addEventListener('focusout', () => {
      delete elemento.dataset.tooltipOculto
    })
    elemento.addEventListener('click', ocultar)
    elemento.addEventListener('keydown', (evento) => {
      if (evento.key === 'Escape') ocultar()
    })
  },
}
