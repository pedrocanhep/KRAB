import assert from 'node:assert/strict'
import { test } from 'node:test'
import { erroDataLancamento, limitesDataLancamento } from '../src/services/datas-lancamento.ts'

test('usa a data de São Paulo e ajusta seis meses ao fim do mês', () => {
  const antesDaMeiaNoite = new Date('2026-09-01T02:59:59Z')
  assert.deepEqual(limitesDataLancamento('recebimento', antesDaMeiaNoite), {
    minima: '2026-02-28',
    maxima: '2026-08-31',
  })
  const meiaNoite = new Date('2026-09-01T03:00:00Z')
  assert.deepEqual(limitesDataLancamento('pagamento', meiaNoite), {
    minima: '2026-03-01',
    maxima: '2026-09-01',
  })
})

test('dez anos de calendário ajustam 29 de fevereiro', () => {
  const bissexto = new Date('2028-02-29T12:00:00Z')
  assert.deepEqual(limitesDataLancamento('vencimento', bissexto), {
    minima: '2027-08-29',
    maxima: '2038-02-28',
  })
})

test('aceita os dois limites e rejeita datas imediatamente fora ou inexistentes', () => {
  for (const tipo of ['recebimento', 'vencimento', 'pagamento'] as const) {
    const limites = limitesDataLancamento(tipo, new Date('2026-09-01T01:00:00Z'))
    assert.equal(erroDataLancamento(limites.minima, tipo, limites), undefined)
    assert.equal(erroDataLancamento(limites.maxima, tipo, limites), undefined)
    assert.match(erroDataLancamento('2026-02-27', tipo, limites) ?? '', /28\/02\/2026/)
    const alem = tipo === 'vencimento' ? '2036-09-01' : '2026-09-01'
    assert.match(erroDataLancamento(alem, tipo, limites) ?? '', /deve estar entre/)
    for (const invalida of ['', '31/02/2026', '2026-02-31', '2026-9-01']) {
      assert.match(erroDataLancamento(invalida, tipo, limites) ?? '', /Informe uma .* válida/)
    }
  }
})
