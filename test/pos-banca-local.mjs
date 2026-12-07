import assert from 'node:assert/strict'
import { createHmac, randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as esperar } from 'node:timers/promises'

function origemLocal(nome) {
  const url = new URL(process.env[nome])
  assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(url.hostname), `${nome} deve ser local`)
  return url.origin
}

const frontend = origemLocal('KRAB_FRONTEND_TESTE')
const caixaPostal = origemLocal('KRAB_MAILPIT_TESTE')
const { chromium } = await import(process.env.KRAB_PLAYWRIGHT ?? 'playwright')
const senhaInicial = 'Krab-senha-local-1!'
const senhaNova = 'Krab-senha-local-2!'
const data = new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' })
const sufixo = randomUUID().slice(0, 8)
const titular = `krab-titular-${sufixo}@example.test`
const outro = `krab-outro-${sufixo}@example.test`
const dinheiro = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' })

function totp(secret) {
  let bits = ''
  for (const letra of secret) {
    const codigo = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(letra)
    assert.ok(codigo >= 0, 'Base32 inválido')
    bits += codigo.toString(2).padStart(5, '0')
  }
  const chave = Buffer.from((bits.match(/.{8}/g) ?? []).map((parte) => parseInt(parte, 2)))
  const contador = Buffer.alloc(8)
  contador.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000)))
  const hmac = createHmac('sha1', chave).update(contador).digest()
  return ((hmac.readUInt32BE(hmac.at(-1) & 15) & 0x7fffffff) % 1e6).toString().padStart(6, '0')
}

async function api(contexto, caminho, { body, token, headers, status = 200, method } = {}) {
  const response = await contexto.request.fetch(`${frontend}/api${caminho}`, {
    method: method ?? (body === undefined ? 'GET' : 'POST'),
    data: body,
    headers: {
      Origin: frontend,
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
  })
  assert.equal(response.status(), status, caminho)
  return status === 204 ? undefined : response.json()
}

async function mensagemPara(email, leitura = new Set()) {
  for (let tentativa = 0; tentativa < 30; tentativa++) {
    const resposta = await fetch(`${caixaPostal}/api/v1/messages`)
    const { messages } = await resposta.json()
    const msg = messages.find((m) => m.To.some((t) => t.Address === email) && !leitura.has(m.ID))
    if (msg) {
      leitura.add(msg.ID)
      const respostaMensagem = await fetch(`${caixaPostal}/api/v1/message/${msg.ID}`)
      const detalhe = await respostaMensagem.json()
      const link = /href=["']([^"']+)["']/i.exec(detalhe.HTML)?.[1]?.replaceAll('&amp;', '&')
      assert.ok(link, 'O e-mail deve conter um link')
      assert.ok(['localhost', '127.0.0.1'].includes(new URL(link).hostname), 'Link deve ser local')
      return link
    }
    await esperar(300)
  }
  assert.fail('E-mail de teste não chegou ao Mailpit')
}

async function aguardarTexto(locator, texto) {
  await locator.filter({ hasText: texto }).waitFor({ state: 'visible' })
}

async function login(page, email, password, secret, ultimaJanela = undefined) {
  await page.goto(`${frontend}/login`)
  await page.locator('#email').fill(email)
  await page.locator('#senha').fill(password)
  await page.getByRole('button', { name: 'Entrar na minha conta' }).click()
  await page.locator('#totp-codigo').waitFor({ state: 'visible' })
  if (!secret) {
    await page.locator('.auth-manual-totp summary').click()
    secret = await page.locator('#totp-secret').inputValue()
  }
  if (Math.floor(Date.now() / 30000) === ultimaJanela || Date.now() % 30000 > 28000) {
    await esperar(30100 - (Date.now() % 30000))
  }
  const janela = Math.floor(Date.now() / 30000)
  await page.locator('#totp-codigo').fill(totp(secret))
  const verificacao = page.waitForResponse((r) => r.url().endsWith('/auth/totp/verificar'))
  await page.getByRole('button', { name: 'Confirmar código' }).click()
  assert.equal((await verificacao).status(), 200, 'Confirmação TOTP')
  await page.waitForURL(`${frontend}/`)
  return { secret, janela }
}

async function zoomChrome(contexto, page, escala) {
  const ajustes = await contexto.newPage()
  await ajustes.goto('chrome://settings/appearance')
  await ajustes.locator('#zoomLevel').selectOption(String(escala / 100))
  await ajustes.close()
  await page.waitForFunction(
    (esperada) => Math.abs(window.devicePixelRatio - esperada) < 0.02,
    escala / 100,
  )
}

const perfil = await mkdtemp(join(tmpdir(), 'krab-chrome-'))
let contexto
try {
  contexto = await chromium.launchPersistentContext(perfil, {
    ...(process.env.KRAB_CHROME_TESTE ? { executablePath: process.env.KRAB_CHROME_TESTE } : {}),
    viewport: null,
    args: ['--window-size=1360,900', '--no-first-run', '--force-device-scale-factor=1'],
  })
  contexto.setDefaultTimeout(10_000)
  const page = contexto.pages()[0]
  const alertasNativos = []
  contexto.on('dialog', async (dialog) => {
    alertasNativos.push(dialog.type())
    await dialog.dismiss()
  })
  const usados = new Set()
  for (const email of [titular, outro]) {
    await api(contexto, '/auth/cadastro', {
      body: {
        nome: 'Pessoa de teste',
        email,
        password: senhaInicial,
        confirmar_senha: senhaInicial,
      },
      status: 201,
    })
    let linkConfirmacao = await mensagemPara(email, usados)
    if (email === titular) {
      await page.goto(`${frontend}/cadastro?confirmacao=1`)
      await page.locator('#confirmacao-email').fill(email)
      await esperar(1100)
      await page.getByRole('button', { name: 'Reenviar confirmação' }).click()
      linkConfirmacao = await mensagemPara(email, usados)
    }
    await page.goto(linkConfirmacao)
    await page.waitForURL(`${frontend}/login`)
  }

  const acesso = await login(page, titular, senhaInicial)
  const cookie = (await contexto.cookies()).find((c) => c.name.endsWith('krab-refresh'))
  assert.ok(cookie?.httpOnly && cookie.sameSite === 'Strict' && cookie.path === '/api/auth')
  assert.equal(await page.evaluate(() => document.cookie.includes('krab-refresh')), false)
  let renovacoes = 0
  page.on('request', (r) => {
    if (r.url().endsWith('/api/auth/sessao')) renovacoes++
  })
  await page.reload()
  await page.locator('.balance-value').waitFor({ state: 'visible' })
  assert.equal(renovacoes, 1, 'restauração inicial deduplicada')
  const sessao = await api(contexto, '/auth/sessao', { method: 'POST' })
  let token = sessao.access_token
  const segunda = await api(contexto, '/auth/sessao', { method: 'POST' })
  assert.ok(segunda.access_token)
  assert.notEqual(
    (await contexto.cookies()).find((c) => c.name === cookie.name)?.value,
    cookie.value,
  )
  await api(contexto, '/auth/sessao', {
    method: 'POST',
    headers: { Origin: 'http://outra-origem.test' },
    status: 403,
  })

  const criarConta = (nome, saldo_inicial) =>
    api(contexto, '/contas', {
      token,
      status: 201,
      body: { nome, tipo: 'caixa', saldo_inicial },
    })
  const b = await criarConta('Banco B', '2000.00')
  const a = await criarConta('Conta A', '1000.00')
  const vazia = await criarConta('Conta sem movimentos', '0.00')
  const criarReceita = (conta_id, descricao, valor, chave) =>
    api(contexto, '/receitas', {
      token,
      status: 201,
      body: { conta_id, descricao, valor, data_recebimento: data, categoria: 'Vendas' },
      headers: { 'Idempotency-Key': chave },
    })
  const chaveA = randomUUID()
  const receitaA = await criarReceita(a.id, 'Receita de A', '500.00', chaveA)
  assert.equal((await criarReceita(a.id, 'Receita de A', '500.00', chaveA)).id, receitaA.id)
  await criarReceita(b.id, 'Receita de B', '300.00', randomUUID())
  const despesaB = await api(contexto, '/despesas', {
    token,
    status: 201,
    body: {
      conta_id: b.id,
      descricao: 'Despesa de B',
      valor: '100.00',
      data_vencimento: data,
      categoria: 'Contas',
    },
  })
  const pagar = (id) =>
    api(contexto, `/despesas/${id}/pagamento`, { token, body: { data_pagamento: data } })
  await pagar(despesaB.despesa.id)

  await page.goto(`${frontend}/?conta_home=${a.id}&cadastro=despesa`)
  const cadastro = page.getByRole('dialog', { name: 'Cadastrar despesa' })
  await cadastro.locator('select').locator(`option[value="${a.id}"]`).waitFor({ state: 'attached' })
  assert.equal(await cadastro.locator('option').nth(1).getAttribute('value'), b.id)
  assert.equal(await cadastro.locator('select').inputValue(), a.id)
  await cadastro.getByLabel('Descrição').fill('Despesa de A')
  await cadastro.getByLabel('Valor (R$)').pressSequentially('20000')
  await cadastro.getByLabel('Vencimento').fill(data)
  await cadastro.getByLabel('Categoria').fill('Contas')
  const registrou = page.waitForResponse(
    (r) => r.request().method() === 'POST' && r.url().endsWith('/api/despesas'),
  )
  await cadastro.getByRole('button', { name: 'Cadastrar despesa' }).click()
  const resultado = await registrou
  assert.equal(resultado.status(), 201)
  const { despesa } = await resultado.json()
  assert.equal(despesa.conta_id, a.id)
  await cadastro.getByRole('button', { name: 'Fechar painel' }).click()

  const saldoHome = (valor) => aguardarTexto(page.locator('.balance-value'), dinheiro.format(valor))
  await saldoHome(1500)
  await aguardarTexto(
    page.locator('.quick-summary dd').filter({ hasText: dinheiro.format(200) }),
    dinheiro.format(200),
  )
  const dashboard = (id = '') =>
    api(contexto, `/dashboard${id ? `?conta_id=${id}` : ''}`, { token })
  assert.deepEqual((await dashboard(a.id)).a_pagar, { total: 200, quantidade: 1 })
  const relatorio = (tipo, id) =>
    api(contexto, `/relatorios/${tipo}?de=${data}&ate=${data}&conta_id=${id}`, { token })
  assert.equal((await relatorio('despesas', a.id)).total, 0)

  await page.getByRole('link', { name: 'Consultar despesas' }).click()
  await aguardarTexto(page.getByRole('row').filter({ hasText: 'Despesa de A' }), 'Pendente')
  const linha = page.getByRole('row').filter({ hasText: 'Despesa de A' })
  await linha.getByRole('button', { name: 'Pagar' }).click()
  await page.getByRole('button', { name: 'Confirmar pagamento' }).click()
  await page
    .getByRole('dialog', { name: 'Confirmar pagamento?' })
    .getByRole('button', { name: 'Registrar pagamento' })
    .click()
  await aguardarTexto(linha, 'Paga')
  await pagar(despesa.id)
  await page.getByRole('link', { name: 'Início' }).click()
  await saldoHome(1300)
  assert.deepEqual((await dashboard(a.id)).a_pagar, { total: 0, quantidade: 0 })
  assert.equal((await dashboard(a.id)).saidas_30d.total, 200)
  assert.equal((await relatorio('despesas', a.id)).total, 200)
  assert.equal((await relatorio('receitas', b.id)).total, 300)
  assert.equal((await dashboard(vazia.id)).saldo_total, 0)
  assert.equal((await dashboard()).saldo_total, 3500)
  assert.equal(
    (await api(contexto, `/extrato?de=${data}&ate=${data}`, { token })).saldo_final,
    3500,
  )

  const seletor = page.locator('#home-account')
  await seletor.selectOption(b.id)
  await saldoHome(2200)
  await seletor.selectOption('')
  await saldoHome(3500)
  // Atrase apenas a entrega da resposta verdadeira de A para simular a chegada fora de ordem.
  const chamadaA = new RegExp(`/api/dashboard\\?conta_id=${a.id}$`)
  const respostaSegurada = Promise.withResolvers()
  const liberarResposta = Promise.withResolvers()
  await page.route(chamadaA, async (rota) => {
    const response = await rota.fetch()
    respostaSegurada.resolve()
    await liberarResposta.promise
    await rota.fulfill({ response })
  })
  await seletor.selectOption(a.id)
  await respostaSegurada.promise
  await seletor.selectOption(b.id)
  await saldoHome(2200)
  const respostaTardia = page.waitForResponse(chamadaA)
  liberarResposta.resolve()
  await respostaTardia
  await page.unroute(chamadaA)
  assert.equal((await page.locator('.balance-value').textContent()).trim(), dinheiro.format(2200))
  await seletor.selectOption(a.id)
  await saldoHome(1300)
  await page.getByRole('button', { name: 'Relatórios', exact: true }).click()
  await page.getByRole('link', { name: /Relatório de despesas/ }).click()
  const relatorioPainel = page.locator('.report-content')
  await aguardarTexto(relatorioPainel.locator('td'), 'Despesa de A')
  await relatorioPainel.getByLabel('Conta', { exact: true }).selectOption(b.id)
  await aguardarTexto(relatorioPainel.locator('td'), 'Despesa de B')
  await relatorioPainel.getByLabel('Conta', { exact: true }).selectOption('')
  await aguardarTexto(relatorioPainel.locator('td'), 'Despesa de A')
  await aguardarTexto(relatorioPainel.locator('td'), 'Despesa de B')

  token = (await api(contexto, '/auth/sessao', { method: 'POST' })).access_token
  const alterar = (tipo, id, valor) =>
    api(contexto, `/${tipo}/${id}`, { token, method: 'PATCH', body: { valor } })
  const excluir = (tipo, id) => api(contexto, `/${tipo}/${id}`, { token, method: 'DELETE' })
  const restaurar = (tipo, id) =>
    api(contexto, `/${tipo}/${id}/restauracao`, { token, method: 'POST' })
  await alterar('receitas', receitaA.id, '510.00')
  await alterar('despesas', despesa.id, '230.00')
  assert.equal((await dashboard(a.id)).saldo_total, 1280)
  await excluir('despesas', despesa.id)
  assert.equal((await dashboard(a.id)).saldo_total, 1510)
  await restaurar('despesas', despesa.id)
  await excluir('receitas', receitaA.id)
  assert.equal((await dashboard(a.id)).saldo_total, 770)
  await restaurar('receitas', receitaA.id)
  assert.equal((await dashboard(a.id)).saldo_total, 1280)
  await alterar('receitas', receitaA.id, '500.00')
  await alterar('despesas', despesa.id, '200.00')

  for (const escala of [100, 125, 150, 200]) {
    await zoomChrome(contexto, page, escala)
    for (const [rota, texto] of [
      ['/receitas', 'Receita de A'],
      ['/despesas', 'Despesa de A'],
      ['/contas', 'Conta A'],
    ]) {
      await page.goto(`${frontend}${rota}`)
      const item = page
        .getByRole('row')
        .filter({ has: page.getByRole('cell', { name: texto, exact: true }) })
      await item.getByRole('button', { name: 'Editar', exact: true }).click()
      await page.waitForFunction(() => document.activeElement?.matches('[data-foco-edicao]'))
      assert.equal(await page.locator('[data-foco-edicao]').inputValue(), texto)
      await page.waitForFunction(() => {
        const campo = document.querySelector('[data-foco-edicao]')
        return (
          campo &&
          campo.getBoundingClientRect().top >= 0 &&
          campo.getBoundingClientRect().bottom <= window.innerHeight
        )
      })
      await page.getByRole('button', { name: 'Cancelar edição' }).click()
      assert.equal(await page.locator('[data-foco-edicao]').inputValue(), '')
    }
  }
  await zoomChrome(contexto, page, 100)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto(`${frontend}/despesas`)
  await page
    .getByRole('row')
    .filter({ hasText: 'Despesa de A' })
    .getByRole('button', { name: 'Editar', exact: true })
    .click()
  await page.waitForFunction(() => document.activeElement?.matches('[data-foco-edicao]'))

  const outroContexto = await chromium.launch({ executablePath: process.env.KRAB_CHROME_TESTE })
  try {
    const outraAba = await outroContexto.newPage()
    await login(outraAba, outro, senhaInicial)
    const sessaoOutro = await api(outraAba.context(), '/auth/sessao', { method: 'POST' })
    await api(outraAba.context(), `/dashboard?conta_id=${a.id}`, {
      token: sessaoOutro.access_token,
      status: 404,
    })
    assert.equal(
      (
        await api(outraAba.context(), `/relatorios/despesas?conta_id=${a.id}`, {
          token: sessaoOutro.access_token,
        })
      ).total,
      0,
    )
  } finally {
    await outroContexto.close()
  }

  await page.goto(frontend)
  await page.getByRole('button', { name: 'Ativar tema claro' }).click()
  await page.getByRole('button', { name: 'Meu perfil' }).click()
  const sair = page.getByRole('button', { name: 'Sair da conta', exact: true })
  await sair.click()
  const modal = page.getByRole('dialog', { name: 'Sair da conta?' })
  await modal.waitFor()
  assert.equal(
    await modal
      .getByRole('button', { name: 'Cancelar' })
      .evaluate((b) => document.activeElement === b),
    true,
  )
  await page.keyboard.press('Tab')
  assert.equal(
    await modal
      .getByRole('button', { name: 'Sair da conta' })
      .evaluate((b) => document.activeElement === b),
    true,
  )
  await page.keyboard.press('Escape')
  await modal.waitFor({ state: 'hidden' })
  assert.equal(await sair.evaluate((b) => document.activeElement === b), true)
  await sair.click()
  await modal.getByRole('button', { name: 'Cancelar' }).click()
  await sair.click()
  await modal.getByRole('button', { name: 'Sair da conta' }).click()
  await page.waitForURL(`${frontend}/login`)
  assert.ok(!(await contexto.cookies()).find((c) => c.name.endsWith('krab-refresh')))
  await page.goto(`${frontend}/despesas`)
  await page.waitForURL(`${frontend}/login`)

  await page.getByRole('link', { name: 'Esqueci minha senha' }).click()
  await page.getByLabel('E-mail').fill(titular)
  await page.getByRole('button', { name: 'Enviar link de recuperação' }).click()
  await aguardarTexto(page.getByRole('status'), 'Se existir uma conta')
  const link = await mensagemPara(titular, usados)
  await page.goto(link)
  await page.waitForURL(`${frontend}/redefinir-senha`)
  await page.locator('#senha-nova').fill(senhaNova)
  await page.locator('#senha-confirmacao').fill(senhaNova)
  await page.getByRole('button', { name: 'Salvar nova senha' }).click()
  const campoTotp = page.locator('#recuperacao-totp')
  await campoTotp.waitFor()
  await api(contexto, '/auth/sessao', { method: 'POST', status: 401 })
  const confirmarTotp = page.getByRole('button', { name: 'Confirmar e salvar nova senha' })
  await campoTotp.fill(totp(acesso.secret) === '000000' ? '000001' : '000000')
  await confirmarTotp.click()
  await aguardarTexto(page.getByRole('alert'), 'Código inválido ou expirado')
  if (Math.floor(Date.now() / 30000) === acesso.janela || Date.now() % 30000 > 28000)
    await esperar(30100 - (Date.now() % 30000))
  const janelaRecuperacao = Math.floor(Date.now() / 30000)
  await campoTotp.fill(totp(acesso.secret))
  await confirmarTotp.click()
  await page.waitForURL(`${frontend}/login?senha=alterada`)
  await page.goto(link)
  await page.locator('#senha-nova').fill(senhaNova)
  await page.locator('#senha-confirmacao').fill(senhaNova)
  await page.getByRole('button', { name: 'Salvar nova senha' }).click()
  await aguardarTexto(page.getByRole('alert'), 'Link inválido ou expirado')

  await api(contexto, '/auth/login', {
    body: { email: titular, password: senhaInicial },
    status: 401,
  })
  const novoPreLogin = await api(contexto, '/auth/login', {
    body: { email: titular, password: senhaNova },
  })
  await api(contexto, '/dashboard', { token: novoPreLogin.access_token, status: 403 })
  await login(page, titular, senhaNova, acesso.secret, janelaRecuperacao)
  await saldoHome(3500)
  const expiravel = await api(contexto, '/auth/sessao', { method: 'POST' })
  const segundosParaVencer = Math.max(0, expiravel.expires_at - Date.now() / 1000 + 1)
  await esperar(segundosParaVencer * 1000)
  await api(contexto, '/dashboard', { token: expiravel.access_token, status: 401 })
  await page.locator('#home-account').selectOption(a.id)
  await saldoHome(1300)
  await page.reload()
  await saldoHome(1300)
  assert.deepEqual(alertasNativos, [])
  console.log(
    'Integração local concluída. Dashboard A/B/consolidado, relatórios, AAL2, cookie, recuperação, zoom e modais.',
  )
} finally {
  await contexto?.close()
  await rm(perfil, { recursive: true, force: true })
}
