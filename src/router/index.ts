import { createRouter, createWebHistory } from 'vue-router'
import { useAuthStore } from '../stores/auth'
import LoginView from '../views/LoginView.vue'
import RecuperacaoSenhaView from '../views/RecuperacaoSenhaView.vue'
import CadastroView from '../views/CadastroView.vue'
import NotFoundView from '../views/NotFoundView.vue'
import AtividadesView from '../views/AtividadesView.vue'
import HomeView from '../views/HomeView.vue'
import CadastrosView from '../views/CadastrosView.vue'

const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),

  routes: [
    {
      path: '/esqueci-senha',
      component: RecuperacaoSenhaView,
      meta: { publica: true, recuperacao: true, titulo: 'Esqueci minha senha' },
    },
    {
      path: '/redefinir-senha',
      component: RecuperacaoSenhaView,
      meta: { publica: true, recuperacao: true, titulo: 'Redefinir senha' },
    },
    { path: '/cadastro', component: CadastroView, meta: { publica: true } },
    { path: '/atividades', component: AtividadesView },
    { path: '/receitas', component: CadastrosView },
    { path: '/contas', component: CadastrosView },
    { path: '/extrato', component: HomeView },
    { path: '/relatorios/receitas', component: HomeView },
    { path: '/relatorios/despesas', component: HomeView },
    { path: '/login', name: 'login', component: LoginView, meta: { publica: true } },
    {
      path: '/',
      name: 'home',
      component: HomeView,
    },
    {
      path: '/despesas',
      name: 'despesas',
      component: CadastrosView,
    },
    {
      path: '/:pathMatch(.*)*',
      name: 'nao-encontrada',
      component: NotFoundView,
      meta: { publica: true },
    },
  ],
})

let voltarAoLoginPorFalha = false

// Executado após instalar o Pinia. A proteção local melhora a navegação;
// as rotas do backend ainda validam cada requisição independentemente.
router.beforeEach(async (to) => {
  if (voltarAoLoginPorFalha && to.name === 'login' && to.query.sessao === 'indisponivel') {
    voltarAoLoginPorFalha = false
    return
  }
  voltarAoLoginPorFalha = false
  // A confirmação de e-mail pode voltar com um token no fragmento. O login continua manual.
  if (to.path === '/login' && to.hash) {
    return { path: to.path, query: to.query, replace: true }
  }
  if (to.name === 'nao-encontrada' || to.meta.recuperacao) return
  if (to.name === 'login' && to.query.senha === 'alterada') return
  const publica = to.meta.publica
  const auth = useAuthStore()
  let autenticado = false
  try {
    await auth.restaurar()
    autenticado = Boolean(auth.accessToken)
  } catch {
    if (!publica) {
      voltarAoLoginPorFalha = true
      return { name: 'login', query: { sessao: 'indisponivel' } }
    }
  }
  if (publica) return autenticado ? '/' : undefined
  if (!autenticado) return '/login'
  // Relatório e cadastro são modos exclusivos, inclusive para URLs digitadas à mão.
  if ((to.path === '/extrato' || to.path.startsWith('/relatorios/')) && to.query.cadastro) {
    const query = { ...to.query }
    delete query.cadastro
    return { path: to.path, query, replace: true }
  }
})

router.afterEach((to) => {
  const titulo =
    typeof to.meta.titulo === 'string'
      ? to.meta.titulo
      : to.name === 'nao-encontrada'
        ? 'Página não encontrada'
        : to.path === '/login'
          ? 'Entrar'
          : to.path === '/cadastro'
            ? to.query.confirmacao === '1'
              ? 'Confirmar e-mail'
              : 'Criar conta'
            : ''
  document.title = titulo ? `${titulo} | KRAB` : 'KRAB'
})

export default router
