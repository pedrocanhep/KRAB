import { z } from 'zod'
import { dataSchema } from './comum.ts'
import { hojeSaoPaulo } from './relatorio.ts'

type TipoDataLancamento = 'recebimento' | 'vencimento' | 'pagamento'

// alteração Pedro: ajusta para o último dia do mês de destino, como o interval do PostgreSQL.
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

function limitesData(tipo: TipoDataLancamento) {
  const hoje = hojeSaoPaulo()
  return {
    minima: deslocarMeses(hoje, -6),
    maxima: tipo === 'vencimento' ? deslocarMeses(hoje, 120) : hoje,
  }
}

export function mensagemIntervaloData(tipo: TipoDataLancamento, limites = limitesData(tipo)) {
  const apresentar = (data: string) => data.split('-').reverse().join('/')
  return `A data de ${tipo} deve estar entre ${apresentar(limites.minima)} e ${apresentar(limites.maxima)}.`
}

function erroDataLancamento(data: string, tipo: TipoDataLancamento) {
  const limites = limitesData(tipo)
  if (data < limites.minima || data > limites.maxima) return mensagemIntervaloData(tipo, limites)
}

// alteração Pedro: o intervalo é calculado a cada validação no calendário de São Paulo.
export function dataLancamentoSchema(tipo: TipoDataLancamento) {
  return dataSchema.pipe(
    z.string().superRefine((data, contexto) => {
      const mensagem = erroDataLancamento(data, tipo)
      if (mensagem) contexto.addIssue({ code: 'custom', message: mensagem })
    }),
  )
}

// alteração Pedro: a edição valida o formato primeiro e só exige o intervalo para uma data nova.
export function erroIntervaloDataEdicao(data: string | undefined, tipo: TipoDataLancamento) {
  if (!data) return
  const mensagem = erroDataLancamento(data, tipo)
  if (mensagem) {
    return new z.ZodError([{ code: 'custom', path: [`data_${tipo}`], message: mensagem }])
  }
}
