# Kit de Submissão — Chrome Web Store (`Comprimi — Comparador de Preços em Farmácias`)

Este guia contém os arquivos prontos e os textos recomendados para preencher cada aba do **Painel de controle do desenvolvedor da Chrome Web Store** (`https://chrome.google.com/webstore/devconsole`).

---

## 1. Pacote da extensão e arquivos visuais já prontos

- **Arquivo `.zip` para upload:** `dist/econo-farma-extension.zip`
  - Contém `manifest.json` (`"manifest_version": 3`, v`1.0.3`) diretamente na raiz do `.zip`, sem pasta intermediária.
- **Ícone da loja (128×128 px):** `icons/icon128.png`
- **Capturas de tela (1280×800 px, PNG 24-bit sem transparência):**
  1. `store-assets/01-painel-receita.png` — Painel lateral com receita, CEP, raio e selos SUS/REMUME/Farmácia Popular
  2. `store-assets/02-relatorio-comparativo.png` — Relatório comparativo com menor preço por item, economia e roteiro otimizado
  3. `store-assets/03-sus-remume-combinados.png` — Cobertura pública (Farmácia Popular, REMUME municipal, RENAME, CEAF) e suporte a medicamentos combinados
- **Bloco promocional pequeno opcional (440×280 px, PNG 24-bit sem transparência):**
  - `store-assets/promo-440x280.png`

---

## 2. Pré-requisito crítico antes de enviar para revisão

### A) URL pública para a Política de Privacidade
Já publicada via GitHub Pages no repositório público separado `vitorluizpaz/econofarma-privacy`:
- **Privacy policy URL (cole na aba Privacidade da Chrome Web Store):** `https://vitorluizpaz.github.io/econofarma-privacy/` *(ou `https://vitorluizpaz.github.io/econofarma-privacy/privacy.html`)*

### B) Conta de teste funcional para o revisor do Google
Ao abrir a extensão pela primeira vez, ela exibe a tela de login/cadastro (`auth-view`).
- **Importante:** se a opção **Confirm email** estiver ligada no painel do Supabase, crie **uma conta pré-confirmada** especificamente para revisão (ex.: `revisor@comprimi...` com uma senha dedicada) e coloque esse login e senha nas **Instruções de teste** abaixo — ou deixe **Confirm email** desligado durante o processo de análise para que o revisor consiga criar uma conta de teste na hora sem travar na caixa de entrada.

---

## 3. Detalhes da loja (Store Listing)

- **Título:** `Comprimi — Comparador de Preços em Farmácias` *(já vem do `manifest.json`)*
- **Resumo (até 132 caracteres):**
  `Compare preços por CEP em farmácias do Brasil, leitura de receita digital e notificação de medicamentos fornecidos pelo SUS.`
- **Categoria:** `Shopping` *(Compras)*
- **Idioma principal:** `Português (Brasil)`
- **Descrição detalhada (copiar e colar):**

```text
O Comprimi ajuda você a comparar preços de receitas médicas em até 14 redes de farmácias do Brasil direto pelo painel lateral do Chrome, calculando tanto a melhor compra combinada quanto a melhor compra em uma única loja.

PRINCIPAIS RECURSOS
• Comparação por CEP e raio de distância (1 km a 25 km): adapta automaticamente as farmácias regionais para o seu CEP e encontra filiais próximas.
• Melhor compra combinada e por loja única: descubra onde cada item está mais barato e quanto economiza comprando em 1 ou mais redes.
• Suporte a medicamentos simples, líquidos (mg/ml, frasco, ampola) e combinados/associações (como Diprospan, Losartana + Hidroclorotiazida e Amoxicilina + Clavulanato).
• Leitura de receita digital (PDF, imagem com QR Code ou texto): extrai medicamentos, dosagens, embalagens e laboratório localmente no navegador.
• Verificação pública automática (SUS, Farmácia Popular, RENAME, Alto Custo CEAF e REMUME municipal por CEP): sinaliza antes da compra quando um item pode ser retirado gratuitamente na Farmácia Popular ou na UBS da sua cidade.
• Suporte a redes com preço online por CEP e redes com sessão/PBM aberta no seu navegador.
• Exportação de relatório comparativo em HTML/PDF para imprimir ou salvar.

PLANOS
• Teste gratuito: 1 comparação completa de até 3 medicamentos por navegador.
• Acesso Vitalício opcional (pagamento único de R$ 30,00 via Mercado Pago): comparações sem limite de medicamentos por receita (uso justo de até 20 comparações/mês).

AVISO INFORMATIVO
Ferramenta exclusivamente informativa. Não substitui orientação médica ou farmacêutica. Confirme preços, estoque e regras de dispensação diretamente na farmácia ou UBS.
```

---

## 4. Privacidade (Privacy)

### Propósito único (Single purpose)
> Compare preços de receitas médicas por CEP em farmácias brasileiras, com leitura local de receita digital e consulta informativa à disponibilidade pública no SUS/Farmácia Popular/REMUME.

### Justificativa das permissões do `manifest.json`
- **`storage`**: Armazenar localmente a sessão autenticada, a lista de medicamentos do usuário, o CEP, o raio selecionado, as farmácias habilitadas, o último relatório comparativo gerado e o identificador técnico de controle do plano gratuito.
- **`sidePanel`**: Exibir a interface principal do comparador de preços no painel lateral do Chrome, permitindo que o usuário visualize e compare receitas enquanto navega.
- **`scripting`**: Injetar o extrator de leitura somente nos resultados de busca das farmácias selecionadas com consulta via aba do navegador (PBM), exclusivamente após o usuário clicar em "Comparar Preços Agora".
- **Permissões de host (`host_permissions`)**:
  - **14 domínios de farmácias** (`drogariacatarinense.com.br`, `precopopular.com.br`, `saojoaofarmacias.com.br`, `paguemenos.com.br`, `drogariaspacheco.com.br`, `drogariasaopaulo.com.br`, `drogariavenancio.com.br`, `farmaciaindiana.com.br`, `extrafarma.com.br`, `farmaciasnissei.com.br`, `panvel.com`, `drogaraia.com.br`, `drogasil.com.br`, `araujo.com.br`): necessários para consultar preços regionais por CEP via catálogo público ou leitura das abas de busca selecionadas pelo usuário.
  - **`dxalkiwhoqdrzbjpozeh.supabase.co`**: autenticar a conta do usuário, sincronizar sua receita/CEP entre dispositivos com isolamento por usuário (RLS), validar cota freemium/vitalício e abrir checkout externo do Mercado Pago.
  - **`cep.awesomeapi.com.br`, `brasilapi.com.br`, `viacep.com.br`, `nominatim.openstreetmap.org`, `photon.komoot.io`**: resolver o endereço/coordenadas do CEP e localizar farmácias próximas apenas quando o usuário ativa o filtro de raio em km.

### Declaração de coleta de dados (marcar no formulário)
Marcar apenas o que a extensão realmente usa:
- **Informações de identificação pessoal** *(Personally identifiable information)*: **Sim** — Nome completo e endereço de e-mail informados no cadastro para criação e sincronização da conta.
- **Informações de saúde** *(Health information)*: **Sim** — Nomes de medicamentos, dosagens e embalagens digitados ou importados pelo próprio usuário para comparação de preços (processamento local de PDF/QR; lista sincronizada apenas na conta autenticada quando em nuvem).
- **Informações de autenticação** *(Authentication information)*: **Sim** — Senha/tokens de sessão autenticada na conta da extensão (nunca coletamos senhas das farmácias).
- **Localização** *(Location)*: **Sim** — Apenas o CEP informado manualmente pelo usuário (e coordenadas aproximadas desse CEP quando o filtro de raio é usado).
- **Demais categorias** (histórico de navegação, dados financeiros/pagamento na extensão, atividade do usuário fora da extensão, comunicações pessoais): **Não coletado** *(pagamento vitalício ocorre externamente no site do Mercado Pago)*.

### Certificações obrigatórias (marcar as 3 caixas)
- Não vendo dados do usuário a terceiros nem os transfiro fora dos casos aprovados.
- Não uso nem transfiro dados do usuário para fins não relacionados ao propósito único da extensão.
- Não uso nem transfiro dados do usuário para avaliar elegibilidade de crédito ou empréstimo.

---

## 5. Distribuição e Pagamentos (Distribution)

- **Visibilidade:** `Público` *(ou `Não listado` se quiser testar com link direto antes de aparecer na busca)*
- **Países:** `Brasil` *(ou Todos, se desejar)*
- **Preço / Monetização:** Gratuito para instalar com compra opcional externa / Freemium (1 comparação gratuita de até 3 itens; Acesso Vitalício opcional de R$ 30,00 processado externamente pelo Mercado Pago).

---

## 6. Instruções de teste (Test instructions — máx. 500 caracteres)

Cole no campo **Test instructions** (~433 caracteres já contando um e-mail/senha de exemplo; troque pelos dados da conta criada no Supabase):

```text
1. Abra o painel lateral no ícone do Comprimi.
2. Entre com a conta de teste:
Email: [SEU_EMAIL_DE_TESTE]
Senha: [SUA_SENHA]
3. Digite um CEP (ex.: 88010-000) e clique em "+ Adicionar" para incluir até 3 itens (ex.: Losartana 50mg 30cp, Rivotril 2,5mg/ml 20ml).
4. Clique em "Comparar Preços Agora" para ver preços e selos SUS/REMUME.
5. Clique em "Abrir Comparativo Completo" para ver o relatório. (1 teste grátis sem pagamento.)
```
