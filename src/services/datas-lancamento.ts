type TipoDataLancamento = 'recebimento' | 'vencimento' | 'pagamento'

const nomes: Record<TipoDataLancamento, string> = {
  recebimento: 'data de recebimento',
  vencimento: 'data de vencimento',
  pagamento: 'data de pagamento',
}

function deslocarMeses(data: string, meses: number): string {
  const destino = new Date(`${data}T00:00:00Z`)
  const dia = destino.getUTCDate()
  destino.setUTCDate(1)
  destino.setUTCMonth(destino.getUTCMonth() + meses)
  const fimDoMes = new Date(destino)
  fimDoMes.setUTCMonth(fimDoMes.getUTCMonth() + 1, 0)
  destino.setUTCDate(Math.min(dia, fimDoMes.getUTCDate()))
  return destino.toISOString().slice(0, 10)
}

export function limitesDataLancamento(tipo: TipoDataLancamento, agora = new Date()) {
  const hoje = agora.toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' })
  return {
    minima: deslocarMeses(hoje, -6),
    maxima: tipo === 'vencimento' ? deslocarMeses(hoje, 120) : hoje,
  }
}

function apresentar(data: string) {
  return data.split('-').reverse().join('/')
}

export function mensagemIntervaloData(
  tipo: TipoDataLancamento,
  limites = limitesDataLancamento(tipo),
) {
  return `A ${nomes[tipo]} deve estar entre ${apresentar(limites.minima)} e ${apresentar(limites.maxima)}.`
}

export function erroDataLancamento(
  data: string,
  tipo: TipoDataLancamento,
  limites = limitesDataLancamento(tipo),
): string | undefined {
  const dia = new Date(`${data}T00:00:00Z`)
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(data) ||
    Number.isNaN(dia.getTime()) ||
    dia.toISOString().slice(0, 10) !== data
  ) {
    return `Informe uma ${nomes[tipo]} válida.`
  }
  if (data < limites.minima || data > limites.maxima) return mensagemIntervaloData(tipo, limites)
}
