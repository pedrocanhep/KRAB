const maximoDigitos = 14 // 12 dígitos inteiros e 2 centavos, conforme o contrato da API.

export function formatarMoeda(decimal: string): string {
  if (!decimal || decimal === '-') return decimal
  const [inteiros = '', centavos = ''] = decimal.split('.')
  return `${inteiros.replace(/\B(?=(\d{3})+$)/g, '.')},${centavos.padEnd(2, '0')}`
}

export function alternarSinalMonetario(decimal: string): string {
  return decimal.startsWith('-') ? decimal.slice(1) : `-${decimal}`
}

export function lerColagemMonetaria(texto: string): string | undefined {
  const valor = texto.trim().replace(/^−/, '-')
  const temMoeda = valor.includes('R$')
  const semMoeda = valor.replace(/^(-?)\s*R\$\s*/, '$1')
  const sinal = semMoeda.startsWith('-') ? '-' : ''
  const quantia = semMoeda.slice(sinal.length).trim()

  if (!temMoeda && /^\d+$/.test(quantia)) return sinal + quantia

  // Um decimal explícito mantém seu valor. Dígitos soltos entram como centavos.
  const brasileiro = /^(?:\d+|\d{1,3}(?:\.\d{3})+)(?:,\d{1,2})?$/
  const decimal = brasileiro.test(quantia)
    ? quantia.replace(/\./g, '').replace(',', '.')
    : /^\d+\.\d{1,2}$/.test(quantia)
      ? quantia
      : undefined
  if (decimal === undefined) return undefined
  const [inteiros, centavos = ''] = decimal.split('.')
  const digitos = `${inteiros}${centavos.padEnd(2, '0')}`.replace(/^0+(?=\d)/, '')
  return sinal + digitos
}

type Acao = { inserir: string } | { apagar: 'anterior' | 'seguinte' | 'selecao' }

export function editarMoeda(texto: string, inicio: number, fim: number, acao: Acao) {
  if ('apagar' in acao && inicio === fim) {
    if (acao.apagar === 'anterior' && inicio > 0) {
      do inicio--
      while (inicio > 0 && /[.,]/.test(texto.charAt(inicio)))
    } else if (acao.apagar === 'seguinte' && fim < texto.length) {
      while (/[.,]/.test(texto.charAt(fim))) fim++
      fim++
    } else {
      return
    }
  }

  const posterior = texto.slice(fim)
  const editado = texto.slice(0, inicio) + ('inserir' in acao ? acao.inserir : '') + posterior
  const sinal = editado.includes('-') ? '-' : ''
  const digitos = editado.replace(/\D/g, '').replace(/^0+(?=\d)/, '')
  if (digitos.length > maximoDigitos) return

  const centavos = digitos.padStart(3, '0')
  const removeuDigito = 'apagar' in acao && /\d/.test(texto.slice(inicio, fim))
  const limpar = !digitos || (removeuDigito && digitos === '0')
  const decimal = limpar ? sinal : `${sinal}${centavos.slice(0, -2)}.${centavos.slice(-2)}`

  // Ancorar pelos dígitos à direita mantém a seleção utilizável quando surgem separadores.
  const formatado = formatarMoeda(decimal)
  let cursor = formatado.length
  let digitosADireita = posterior.replace(/\D/g, '').length
  while (cursor > sinal.length && digitosADireita > 0) {
    if (/\d/.test(formatado.charAt(--cursor))) digitosADireita--
  }
  while (cursor > sinal.length && /[.,]/.test(formatado.charAt(cursor - 1))) cursor--

  return { decimal, cursor }
}
