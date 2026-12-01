import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  alternarSinalMonetario,
  editarMoeda,
  formatarMoeda,
  lerColagemMonetaria,
} from '../src/components/forms/mascara-monetaria.ts'

test('dígitos entram pelos centavos e ganham separador de milhares', () => {
  const exemplos = [
    ['1', '0,01', '0.01'],
    ['10', '0,10', '0.10'],
    ['71900', '719,00', '719.00'],
    ['300000', '3.000,00', '3000.00'],
  ] as const

  for (const [digitos, esperado, decimal] of exemplos) {
    let atual = ''
    for (const inserir of digitos) {
      const tela = formatarMoeda(atual)
      const edicao = editarMoeda(tela, tela.length, tela.length, { inserir })
      assert.ok(edicao)
      atual = edicao.decimal
      assert.equal(edicao.cursor, formatarMoeda(atual).length)
    }
    assert.equal(atual, decimal)
    assert.equal(formatarMoeda(atual), esperado)
  }
})

test('Backspace e Delete atravessam separadores e permitem limpar o campo', () => {
  assert.deepEqual(editarMoeda('1.234,56', 2, 2, { apagar: 'anterior' }), {
    decimal: '234.56',
    cursor: 0,
  })
  assert.deepEqual(editarMoeda('1.234,56', 5, 5, { apagar: 'seguinte' }), {
    decimal: '123.46',
    cursor: 5,
  })
  assert.equal(editarMoeda('0,10', 4, 4, { apagar: 'anterior' })?.decimal, '0.01')
  assert.equal(editarMoeda('0,01', 4, 4, { apagar: 'anterior' })?.decimal, '')
  assert.equal(editarMoeda('9.876,54', 0, 8, { apagar: 'selecao' })?.decimal, '')
})

test('a edição substitui toda ou parte da seleção e acompanha o cursor', () => {
  assert.deepEqual(editarMoeda('1.234,56', 2, 5, { inserir: '9' }), {
    decimal: '19.56',
    cursor: 2,
  })
  assert.deepEqual(editarMoeda('1.234,56', 0, 8, { inserir: '7' }), {
    decimal: '0.07',
    cursor: 4,
  })
})

test('colagem preserva valores explícitos em reais e trata dígitos soltos como centavos', () => {
  for (const [texto, decimal] of [
    ['R$\u00a01.234,56', '1234.56'],
    ['1234.56', '1234.56'],
    ['42,5', '42.50'],
    ['1.234', '1234.00'],
    ['R$ 719', '719.00'],
    ['71900', '719.00'],
    ['−R$ 3.000,80', '-3000.80'],
  ] as const) {
    const inserir = lerColagemMonetaria(texto)
    assert.ok(inserir)
    assert.equal(editarMoeda('', 0, 0, { inserir })?.decimal, decimal)
  }
  const centavos = lerColagemMonetaria('0,50')
  assert.ok(centavos)
  assert.equal(editarMoeda('1,25', 2, 4, { inserir: centavos })?.decimal, '1.50')
  assert.equal(lerColagemMonetaria('1,234.56'), undefined)
  assert.equal(lerColagemMonetaria('1,2345'), undefined)
  assert.equal(lerColagemMonetaria('abc 123'), undefined)
})

test('o sinal negativo pode ser ativado, preenchido e removido', () => {
  const sinal = alternarSinalMonetario('')
  assert.equal(formatarMoeda(sinal), '-')
  assert.equal(editarMoeda(sinal, 1, 1, { inserir: '71900' })?.decimal, '-719.00')
  assert.equal(formatarMoeda('-3000.01'), '-3.000,01')
  assert.equal(editarMoeda('-0,01', 5, 5, { apagar: 'anterior' })?.decimal, '-')
  assert.equal(editarMoeda('-', 1, 1, { apagar: 'anterior' })?.decimal, '')
  assert.equal(alternarSinalMonetario('-3000.01'), '3000.01')
})

test('o limite de 12 dígitos inteiros mantém todos os centavos sem arredondar', () => {
  const maximo = '999.999.999.999,99'
  const inserir = lerColagemMonetaria(maximo)
  assert.ok(inserir)
  const decimal = editarMoeda('', 0, 0, { inserir })?.decimal
  assert.equal(decimal, '999999999999.99')
  assert.equal(formatarMoeda(decimal), maximo)
  assert.equal(editarMoeda(maximo, maximo.length, maximo.length, { inserir: '1' }), undefined)
  assert.equal(editarMoeda('', 0, 0, { inserir: '100000000000000' }), undefined)
})
