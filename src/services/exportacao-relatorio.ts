import { obterExtrato, type Extrato, type Relatorio } from './relatorios'
import { dataFinanceira, moeda } from './dashboard'
import logoImpressao from '../../midia/logo-completa-cor-principal.png'

// A exportação possui paginação própria e nunca altera a consulta visível.
export async function consultarExtratoCompleto(filtros: URLSearchParams, token: string) {
  const query = new URLSearchParams(filtros)
  query.set('limit', '500')
  const itens: Extrato['itens'] = []
  const ids = new Set<string>()
  let primeira: Extrato | undefined
  for (let pagina = 0; pagina < 100; pagina++) {
    query.set('offset', String(itens.length))
    const dados = await obterExtrato(query, token)
    primeira ??= dados
    if (
      dados.saldo_final !== primeira.saldo_final ||
      dados.saldo_atual !== primeira.saldo_atual ||
      JSON.stringify(dados.totais) !== JSON.stringify(primeira.totais)
    )
      throw new Error(
        'Os dados mudaram durante a exportação. Aplique os filtros e tente novamente.',
      )
    for (const item of dados.itens) {
      const chave = `${item.tipo}-${item.id}`
      if (ids.has(chave))
        throw new Error('A paginação retornou registros repetidos. Tente novamente.')
      ids.add(chave)
      itens.push(item)
    }
    if (itens.length === primeira.totais.quantidade) return { ...primeira, itens }
    if (!dados.itens.length || itens.length > primeira.totais.quantidade) break
  }
  throw new Error(
    'Não foi possível obter todos os registros com segurança. Reduza o período e tente novamente.',
  )
}
const escapar = (valor: unknown) =>
  String(valor).replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  )
const estiloImpressao = `
  @page {
    size: A4 landscape;
    margin: 15mm 14mm 18mm;
    @bottom-right { content: "Página " counter(page) " de " counter(pages); color:#456255; font:9pt Arial,sans-serif; }
  }
  * { box-sizing:border-box }
  body { margin:0; color:#16372b; background:#f4f3ed; font:12px/1.45 Arial,sans-serif }
  main,.preview-controls { max-width:1100px; margin:20px auto; padding:0 20px }
  main { background:#fffef9; padding:26px; border:1px solid #b8c9bf; border-radius:16px }
  .preview-controls { display:flex; gap:12px 18px; flex-wrap:wrap; align-items:center }
  .preview-controls p { margin:0 }
  button { min-height:42px; padding:9px 15px; border:0; border-radius:8px; background:#146647; color:white; font:inherit; font-weight:700; cursor:pointer }
  button:focus-visible { outline:3px solid #146647; outline-offset:3px }
  header { display:grid; grid-template-columns:minmax(0,1fr) auto; gap:12px; align-items:start; border-bottom:3px solid #278463; padding-bottom:14px }
  header img { width:138px; height:auto; filter:brightness(.48) saturate(1.4) }
  h1 { margin:0 0 6px; font-size:26px; line-height:1.15 }
  h2 { margin:19px 0 9px; font-size:15px }
  .metadata { display:flex; flex-wrap:wrap; gap:6px 18px; margin:12px 0; color:#365448 }
  .metadata div { display:flex; gap:5px }
  dt { font-weight:700 }
  dd { margin:0; overflow-wrap:anywhere }
  .summary { display:grid; grid-template-columns:repeat(auto-fit,minmax(112px,1fr)); gap:6px; margin:14px 0 }
  .summary div { padding:9px 11px; background:#e6f3ed; border:1px solid #bcd2c7; border-radius:6px }
  .summary dt { font-size:11px }
  .summary dd { margin-top:4px; font-weight:700; font-size:15px; font-variant-numeric:tabular-nums }
  table { width:100%; border-collapse:collapse }
  th,td { text-align:left; padding:7px; border-bottom:1px solid #ccd8d1; overflow-wrap:anywhere }
  th { background:#e6f3ed }
  thead { display:table-header-group }
  tr,header,.summary div { break-inside:avoid }
  h2 { break-after:avoid }
  .money { white-space:nowrap; text-align:right; font-variant-numeric:tabular-nums }
  .despesa { color:#8d2336 }
  .empty { padding:16px; border:1px solid #b8c9bf; border-radius:8px }
  footer { margin-top:18px; padding-top:8px; border-top:1px solid #ccd8d1; font-size:10px; color:#456255 }
  @media(max-width:560px) {
    main { margin:8px; padding:14px }
    header { grid-template-columns:1fr }
    .table-window { overflow-x:auto }
  }
  @media print {
    body,main { margin:0; padding:0; max-width:none; background:white }
    main { border:0 }
    .preview-controls { display:none }
    table,th,.summary,.summary div { print-color-adjust:exact }
  }
`

function documentoImpressao(
  titulo: string,
  nome: string,
  metadados: [string, string][],
  conteudo: string,
) {
  const logo = new URL(logoImpressao, window.location.href).href
  const gerado = new Intl.DateTimeFormat('pt-BR', {
    dateStyle: 'short',
    timeStyle: 'short',
    timeZone: 'America/Sao_Paulo',
  }).format(new Date())
  const filtros = [...metadados, ['Gerado em', gerado]]
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapar(nome)}</title><style>${estiloImpressao}</style></head><body>
    <div class="preview-controls">
      <button onclick="window.print()">Imprimir / Salvar como PDF</button>
      <p>Use “Salvar como PDF” no diálogo de impressão.</p>
    </div>
    <main><header><h1>${escapar(titulo)}</h1><img src="${escapar(logo)}" alt="KRAB"></header>
    <dl class="metadata">${filtros.map(([rotulo, valor]) => `<div><dt>${escapar(rotulo)}:</dt><dd>${escapar(valor)}</dd></div>`).join('')}</dl>
    ${conteudo}
    <footer>Documento gerado pelo KRAB</footer></main></body></html>`
}

export function documentoRelatorio(
  titulo: string,
  conta: string,
  extrato: Extrato,
  resumo: Relatorio | null,
  nome: string,
  filtros: URLSearchParams,
) {
  const linha = (rotulo: string, valor: string | number) =>
    `<div><dt>${escapar(rotulo)}</dt><dd>${escapar(valor)}</dd></div>`
  const totais = resumo
    ? linha('Total', moeda(resumo.total)) +
      linha('Registros', resumo.quantidade) +
      (resumo.a_pagar
        ? linha('A pagar por vencimento', moeda(resumo.a_pagar.total)) +
          linha('Despesas pendentes', resumo.a_pagar.quantidade)
        : '')
    : linha('Entradas', moeda(extrato.totais.entradas)) +
      linha('Saídas', moeda(extrato.totais.saidas)) +
      linha('Resultado do período', moeda(extrato.totais.saldo_periodo)) +
      (extrato.saldo_final === undefined
        ? ''
        : linha('Saldo final do período', moeda(extrato.saldo_final))) +
      linha('Saldo atual', moeda(extrato.saldo_atual)) +
      linha('Registros', extrato.totais.quantidade)
  const tipo = filtros.get('tipo')
  const categorias = resumo?.categorias.length
    ? `<h2>Totais por categoria</h2><div class="table-window"><table><thead><tr><th>Categoria</th><th>Quantidade</th><th>Participação</th><th class="money">Total</th></tr></thead><tbody>${resumo.categorias.map((c) => `<tr><td>${escapar(c.categoria)}</td><td>${escapar(c.quantidade)}</td><td>${escapar(c.percentual.toLocaleString('pt-BR'))}%</td><td class="money">${escapar(moeda(c.total))}</td></tr>`).join('')}</tbody></table></div>`
    : ''
  const movimentos = extrato.itens.length
    ? `<div class="table-window"><table><thead><tr><th>Data</th><th>Descrição</th><th>Conta</th><th>Categoria</th><th>Tipo</th><th class="money">Valor</th></tr></thead><tbody>${extrato.itens.map((i) => `<tr><td>${escapar(dataFinanceira(i.data))}</td><td>${escapar(i.descricao)}</td><td>${escapar(i.conta_nome)}</td><td>${escapar(i.categoria)}</td><td>${i.tipo === 'receita' ? 'Receita' : 'Despesa paga'}</td><td class="money ${i.tipo === 'receita' ? 'receita' : 'despesa'}">${escapar(moeda(i.valor))}</td></tr>`).join('')}</tbody></table></div>`
    : '<p class="empty">Nenhuma movimentação efetivada para os filtros aplicados.</p>'
  return documentoImpressao(
    titulo,
    nome,
    [
      ['Período', `${dataFinanceira(extrato.periodo.de)} a ${dataFinanceira(extrato.periodo.ate)}`],
      ['Conta', conta],
      ['Tipo', tipo === 'receitas' ? 'Receitas' : tipo === 'despesas' ? 'Despesas pagas' : 'Todos'],
      ['Categoria', filtros.get('categoria') ?? 'Todas'],
      ['Ordenação', filtros.get('ordem') === 'categoria' ? 'Categoria' : 'Data'],
    ],
    `<dl class="summary">${totais}</dl>${categorias}<h2>Movimentações efetivadas</h2>${movimentos}`,
  )
}

// Listagens usam o limite de 100 aceito pelos três cadastros.
export async function consultarListagemCompleta<T extends { id: string }>(
  buscar: (offset: number) => Promise<{ itens: T[]; total: number }>,
): Promise<T[]> {
  const itens: T[] = []
  const ids = new Set<string>()
  let total: number | undefined
  for (let pagina = 0; pagina < 100; pagina++) {
    const dados = await buscar(itens.length)
    total ??= dados.total
    if (!Number.isSafeInteger(total) || total < 0 || dados.total !== total)
      throw new Error('A listagem mudou durante a exportação. Tente novamente.')
    for (const item of dados.itens) {
      if (ids.has(item.id))
        throw new Error('A paginação retornou registros repetidos. Tente novamente.')
      ids.add(item.id)
      itens.push(item)
    }
    if (itens.length === total) return itens
    if (!dados.itens.length || itens.length > total) break
  }
  throw new Error(
    'Não foi possível obter todos os registros com segurança. Refine os filtros e tente novamente.',
  )
}

export function abrirImpressao() {
  const janela = window.open('', '_blank')
  if (!janela) throw new Error('Permita abrir a janela de impressão para salvar o PDF.')
  janela.document.body.textContent = 'Preparando documento completo…'
  return janela
}

export async function imprimirDocumento(janela: Window, html: string) {
  if (janela.closed) throw new Error('A janela de impressão foi fechada. Tente novamente.')
  janela.document.open()
  janela.document.write(html)
  janela.document.close()
  await Promise.all(
    [...janela.document.images].map((imagem) => imagem.decode().catch(() => undefined)),
  )
  if (janela.closed) throw new Error('A janela de impressão foi fechada. Tente novamente.')
  janela.focus()
  janela.print()
}

export function documentoListagem(
  titulo: string,
  nome: string,
  filtros: [string, string][],
  colunas: string[],
  linhas: string[][],
) {
  const tabela = linhas.length
    ? `<div class="table-window"><table><thead><tr>${colunas.map((c) => `<th scope="col">${escapar(c)}</th>`).join('')}</tr></thead><tbody>${linhas.map((linha) => `<tr>${linha.map((valor, i) => `<td${colunas[i]?.includes('Valor') || colunas[i]?.includes('Saldo') ? ' class="money"' : ''}>${escapar(valor)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`
    : '<p class="empty">Nenhum registro encontrado para os filtros aplicados.</p>'
  return documentoImpressao(titulo, nome, filtros, tabela)
}
