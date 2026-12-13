<div align="center">

<img src="icons/icon128.png" alt="Logo Comprimi" width="88" height="88" />

# Comprimi — Comparador de Preços em Farmácias

**Compare toda a sua receita médica por CEP em até 14 redes de farmácias do Brasil, aproveite preços com seu PBM/CPF logado e identifique automaticamente medicamentos gratuitos pelo SUS.**

[![Manifest V3](https://img.shields.io/badge/Chrome-Manifest%20V3-157A4F?style=flat-square&logo=googlechrome&logoColor=white)](https://chromewebstore.google.com/detail/flaoodkmncdnjopciiahjjodpfodpelm)
[![Versão](https://img.shields.io/badge/Versão-1.0.5-0F6640?style=flat-square)](manifest.json)
[![CI](https://img.shields.io/github/actions/workflow/status/vitorluizpaz/econo-farma-extension/ci.yml?branch=main&style=flat-square&label=CI)](https://github.com/vitorluizpaz/econo-farma-extension/actions/workflows/ci.yml)
[![CodeQL](https://img.shields.io/github/actions/workflow/status/vitorluizpaz/econo-farma-extension/codeql.yml?branch=main&style=flat-square&label=CodeQL)](https://github.com/vitorluizpaz/econo-farma-extension/actions/workflows/codeql.yml)
[![Licença](https://img.shields.io/badge/Licença-CC%20BY--NC%204.0-0B1A14?style=flat-square)](LICENSE)

[**Instalar na Chrome Web Store**](https://chromewebstore.google.com/detail/flaoodkmncdnjopciiahjjodpfodpelm) ·
[**Site Oficial & Tutorial**](https://comprimi.com.br/) ·
[**Vídeo Aula (YouTube)**](https://youtu.be/O0qq_ytrVzY) ·
[**Política de Privacidade**](https://vitorluizpaz.github.io/econofarma-privacy/)

</div>

---

## Visão geral

O **Comprimi** é uma extensão **Google Chrome Manifest V3** (zero-build em ES Modules) projetada para quem compra receitas contínuas ou múltiplas apresentações. Em vez de pesquisar manualmente farmácia por farmácia, ela consulta **em paralelo** redes regionais e abas logadas no navegador, aplica regras rigorosas contra erros de dosagem/caixa e mostra se vale mais comprar **tudo em uma única loja** ou **dividir a receita (compra combinada)**.

<div align="center">

| Painel da Receita & Raio | Relatório Comparativo | SUS, REMUME & Combinados |
| :---: | :---: | :---: |
| <img src="store-assets/01-painel-receita.png" alt="Painel lateral do Comprimi" width="260" /> | <img src="store-assets/02-relatorio-comparativo.png" alt="Relatório comparativo de preços" width="260" /> | <img src="store-assets/03-sus-remume-combinados.png" alt="Selos SUS, REMUME e medicamentos combinados" width="260" /> |

</div>

---

## Sumário

- [Principais diferenciais](#principais-diferenciais)
- [Redes suportadas (14 farmácias)](#redes-suportadas-14-farmácias)
- [Cobertura SUS, RENAME, REMUME e Farmácia Popular](#cobertura-sus-rename-remume-e-farmácia-popular)
- [Modelo Freemium, Acesso Vitalício e Cupons](#modelo-freemium-acesso-vitalício-e-cupons)
- [Arquitetura e estrutura do projeto](#arquitetura-e-estrutura-do-projeto)
- [Instalação local no Chrome (modo desenvolvedor)](#instalação-local-no-chrome-modo-desenvolvedor)
- [Configuração do backend (Supabase + Mercado Pago)](#configuração-do-backend-supabase--mercado-pago)
- [Testes automatizados e empacotamento (`.zip`)](#testes-automatizados-e-empacotamento-zip)
- [CI/CD e release](#cicd-e-release)
- [Privacidade e transparência](#privacidade-e-transparência)
- [Licença](#licença)

---

## Principais diferenciais

1. **Preços reais de PBM / convênio no seu Chrome**  
   Para redes com login e programa de benefícios (**Panvel**, **Droga Raia**, **Drogasil**, **Farmácias Nissei** e **Drogaria Araujo**), o Comprimi lê os preços usando a sessão já autenticada e o CEP definidos por você no próprio navegador.
2. **Simulação regional por CEP e filtro por raio (1 km a 25 km)**  
   Geocodifica o CEP (**AwesomeAPI**, **BrasilAPI**, **ViaCEP**) e localiza filiais dentro do raio escolhido via **OpenStreetMap Nominatim / Photon**, evitando resultados fora do seu município e exibindo a distância aproximada por rede.
3. **Motor de correspondência específico para medicamentos brasileiros**  
   - **Comprimidos e cápsulas:** distingue quantidades de caixa (`30cp` × `60cp`), marcas preferidas (ex.: `Medley`) e formas de liberação (`CR`, `ER`, `XR`, `LP`).
   - **Líquidos, gotas e frascos:** casa apresentações como `Rivotril GOTAS 2,5mg/ml 20ml`, `Amoxicilina 250mg/5ml 150ml` e `1 frasco`, inclusive quando farmácias omitem `/ml` (`2,5mg Gotas 20ml`), omitem `"Gotas"` (`Solução Oral 20ml`) ou exibem apenas o volume (`Rivotril 20ml B1`), bloqueando comprimidos.
   - **Combinados e associações:** reconhece fórmulas com dois ativos ou concentrações (como `Diprospan 5mg + 2mg/ml`, `Losartana + Hidroclorotiazida 50/12,5mg` e `Amoxicilina + Clavulanato`).
4. **Leitura 100% local de receitas (PDF, PNG, JPEG e QR Code)**
   Importa PDFs digitais (incluindo fontes codificadas), PDFs escaneados e mistos de até 10 páginas e imagens PNG/JPEG. PDF.js e Tesseract com modelo em português são empacotados na extensão; não há download de código/modelo nem envio do documento a servidores. QR Code é complementar. Confira os itens na prévia: manuscritos ou imagens desfocadas podem exigir correção manual. Limites: 20 MB por arquivo e 40 megapixels por imagem.
5. **Loja única × compra combinada + Exportação PDF/HTML**  
   Gera um relatório interativo com busca interna, filtro de itens no SUS, link direto para cada oferta (`Abrir oferta ↗`), **HTML offline** autocontido e impressão/exportação em **PDF**.

---

## Redes suportadas (14 farmácias)

As redes são exibidas dinamicamente conforme a UF/região do CEP (ou todas com **Todas do Brasil**):

| Rede | Método de consulta | Cobertura regional (UF) | Origem exibida no relatório |
| :--- | :--- | :--- | :--- |
| **Drogarias Pacheco** | API Regional VTEX | RJ, MG, ES, PR, SP, DF, GO | VTEX CEP / Filial ou Catálogo |
| **Drogaria São Paulo** | API Regional VTEX | SP, MG, RJ, PR, BA, PE, AL, PB | VTEX CEP / Filial ou Catálogo |
| **Drogaria Catarinense** | API Regional VTEX | SC, PR | VTEX CEP / Filial ou Catálogo |
| **Preço Popular** | API Regional VTEX | SC, PR, RS | VTEX CEP / Filial ou Catálogo |
| **Farmácias São João** | API Regional VTEX | RS, SC, PR | VTEX CEP / Filial ou Catálogo |
| **Drogaria Venancio** | API Regional VTEX | RJ | VTEX CEP / Filial ou Catálogo |
| **Farmácia Indiana** | API Regional VTEX | MG, BA, ES | VTEX CEP / Filial ou Catálogo |
| **Extrafarma** | API Regional VTEX | PA, CE, MA, PI, RN, PB, PE, BA, SE, AL, AM, AP, TO, SP | VTEX CEP / Filial ou Catálogo |
| **Pague Menos** | API Regional VTEX | Nacional (`ALL`) | VTEX CEP / Filial ou Catálogo |
| **Farmácias Nissei** | Aba logada (`Aba PBM`) | PR, SC, SP | Página do site (sessão/PBM) |
| **Panvel** | Aba logada (`Aba PBM`) | RS, SC, PR, SP | Página do site (sessão/PBM) |
| **Droga Raia** | Aba logada (`Aba PBM`) | Nacional (`ALL`) | Página do site (sessão/PBM) |
| **Drogasil** | Aba logada (`Aba PBM`) | Nacional (`ALL`) | Página do site (sessão/PBM) |
| **Drogaria Araujo** | Aba logada (`Aba PBM`) | MG | Página do site (sessão/PBM) |

---

## Cobertura SUS, RENAME, REMUME e Farmácia Popular

Antes da compra privada, [`sus_catalog.js`](src/core/sus_catalog.js) classifica automaticamente os princípios ativos da receita em base local:

- **Programa Farmácia Popular (PFPB):** sinaliza itens gratuitos disponíveis em farmácias credenciadas.
- **SUS • RENAME Básica:** medicamentos fornecidos na atenção básica (UBS/postos).
- **Alto Custo • CEAF / RENAME:** medicamentos do Componente Especializado.
- **REMUME Municipal (por CEP + referência nacional):** identifica medicamentos frequentemente ofertados nas listas municipais de saúde para conferência na UBS da cidade.

---

## Modelo Freemium, Acesso Vitalício e Cupons

| Recurso | Plano Gratuito | Acesso Vitalício (R$ 30,00 — pagamento único) |
| :--- | :--- | :--- |
| Comparações | **1 comparação gratuita** | **Comparações ilimitadas** |
| Itens por receita | Até **3 medicamentos** | **Sem limite** |
| Redes consultadas | Até 14 redes (VTEX + PBM) | Até 14 redes (VTEX + PBM) |
| Raio por CEP, PDF/QR, SUS e REMUME | Sim | Sim |
| Proteção & sincronização | `chrome.storage` + `localStorage` + `IndexedDB` + `device_trials` (Supabase) | Conta sincronizada via Supabase RLS |

- **Checkout Mercado Pago:** desbloqueio automático (Pix ou cartão) via Edge Functions `create-mp-checkout` + `mp-webhook`.
- **Cupons vitalícios:** botão **"Tenho um cupom"** no rodapé da extensão e no card do plano, validados no servidor via RPC `redeem_activation_code` (`max_uses` e `expires_at`).

O plano gratuito continua com 1 comparação de até 3 medicamentos por navegador. Apenas contas com Acesso Vitalício ativo (pagamento ou cupom) têm comparações ilimitadas e sem limite de medicamentos. Novos cadastros começam no plano gratuito.

Para remover a cota mensal do vitalício em um banco existente, execute `supabase/migrations/20261212_unlimited_lifetime.sql`. O RPC legado continua disponível e devolve contador zero para vitalícios, sem promover contas gratuitas. `20261212_restore_free_plan.sql` corrige especificamente a liberação geral indevida de 12/12/2026, preservando pagamentos, cupons e o histórico do teste gratuito.


---

## Arquitetura e estrutura do projeto

```mermaid
flowchart LR
  UI["Side Panel MV3<br/>(sidepanel/)"] --> Parser["PDF / QR & Receita<br/>(prescription_parser, pdf_text)"]
  UI --> Core["Normalização & Matching<br/>(catalog, matching, sus_catalog)"]
  UI --> Geo["CEP & Raio<br/>(regions, radius)"]
  UI --> Auth["Auth & Freemium<br/>(auth, supabase_auth, freemium)"]
  Core --> VTEX["Consulta VTEX Paralela<br/>(vtex.js)"]
  Core --> PBM["Abas PBM Chrome<br/>(dom_extractor.js)"]
  VTEX --> Report["Resumo & Relatório HTML/PDF<br/>(summary, report_html, report/)"]
  PBM --> Report
```

```text
econo-farma-extension/
├── manifest.json                         # Manifesto Chrome Extension MV3 (v1.0.5)
├── privacy.html                          # Política de privacidade (LGPD + Chrome Web Store)
├── package.json                          # Scripts: lint, test, pack, validate, check
├── eslint.config.js                      # Regras do ESLint (flat config)
├── STORE_SUBMISSION.md                   # Checklist e textos prontos da Chrome Web Store
├── .github/                              # Workflows de CI, CodeQL, release e Dependabot
├── scripts/                              # Pacote .zip, validação, versão e envio à Chrome Web Store
├── icons/                                # Ícones do Comprimi (16px, 48px, 128px)
├── store-assets/                         # Capturas 1280x800 e banner 440x280 da loja
├── background/
│   └── service_worker.js                 # Service Worker MV3 (Side Panel)
├── sidepanel/
│   ├── index.html                        # Interface do painel lateral (auth, receita, cupom)
│   ├── styles.css                        # Design system claro Comprimi
│   └── app.js                            # Controlador, buscas paralelas e extração PBM
├── report/
│   ├── report.html                       # Relatório completo em nova aba
│   └── report.js                         # Filtros interativos e exportação PDF/HTML
├── src/core/
│   ├── auth.js                           # Autenticação unificada (Supabase ou PBKDF2 local)
│   ├── supabase_auth.js                  # Cliente leve Supabase Auth + PostgREST
│   ├── supabase_config.js                # URL e chave pública publishable do Supabase
│   ├── freemium.js                       # Teste gratuito, vitalício ilimitado, cupons e Mercado Pago
│   ├── freemium_config.js                # Parâmetros do plano (3 meds grátis, R$ 30, vitalício ilimitado)
│   ├── catalog.js                        # Catálogo das 14 redes e parser de criação manual
│   ├── regions.js                        # Mapeamento de UF/região por CEP
│   ├── radius.js                         # Geocodificação de CEP e filtro geográfico por raio (km)
│   ├── vtex.js                           # Busca VTEX, sellers regionais e simulação de estoque
│   ├── dom_extractor.js                  # Extrator JSON-LD, __NEXT_DATA__ e cards DOM
│   ├── matching.js                       # Correspondência exata (comprimidos, gotas, combinados)
│   ├── pdf_text.js                       # Extrator local de PDF (FlateDecode, CID/hex, QR /URI)
│   ├── prescription_parser.js            # Parser local de receitas digitais
│   ├── sus_catalog.js                    # Base local SUS, RENAME, CEAF, Farmácia Popular e REMUME
│   ├── summary.js                        # Totais por farmácia, compra combinada e economia máxima
│   └── report_html.js                    # Gerador de relatório HTML editorial sanitizado
├── supabase/
│   ├── schema.sql                        # Tabelas, políticas RLS e RPCs
│   └── functions/
│       ├── create-mp-checkout/index.ts   # Edge Function: Checkout Pro Mercado Pago (R$ 30)
│       └── mp-webhook/index.ts           # Edge Function: webhook MP → ativa Vitalício
└── tests/
    └── extension.test.js                 # Suíte de testes automatizados (node:test)
```

---

## Instalação local no Chrome (modo desenvolvedor)

1. Abra `chrome://extensions` no Google Chrome (**116+**).
2. Ative o **Modo do desenvolvedor** no canto superior direito.
3. Clique em **Carregar sem compactação** (*Load unpacked*) e selecione a pasta `econo-farma-extension`.
4. Clique no ícone do **Comprimi** na barra do Chrome para abrir o painel lateral:
   - Crie sua conta ou entre na sua conta existente (1 comparação grátis até 3 medicamentos).
   - Informe o **CEP** e o **Raio máximo** (1 a 25 km).
   - Adicione medicamentos em **+ Adicionar** ou importe uma receita em **Receita QR/PDF**.
   - *(Opcional)* Clique em **Abrir Panvel / Droga Raia / Nissei** uma vez para logar e definir seu CEP.
   - Clique em **Comparar Preços Agora** e abra o **Comparativo Completo**.

---

## Configuração do backend (Supabase + Mercado Pago)

### 1. Supabase (contas, sincronização e planos)

1. Crie um projeto no [supabase.com](https://supabase.com) e execute [`supabase/schema.sql`](supabase/schema.sql) no **SQL Editor**.
2. Em **Project Settings → API**, configure a **Project URL** e a chave **`publishable` / `anon`** em [`src/core/supabase_config.js`](src/core/supabase_config.js) *(nunca insira a chave `service_role` na extensão)*.

### 2. Mercado Pago (checkout automático R$ 30,00)

1. Publique as Edge Functions [`create-mp-checkout`](supabase/functions/create-mp-checkout/index.ts) e [`mp-webhook`](supabase/functions/mp-webhook/index.ts) com verificação JWT desligada no gateway (a validação de usuário e de assinatura é feita dentro das funções).
2. Configure nos **Secrets** das Edge Functions: `MP_ACCESS_TOKEN` e `MP_WEBHOOK_SECRET`.
3. No painel do Mercado Pago, aponte o webhook de **Pagamentos** (`Payments`) para `https://SEU_PROJETO.supabase.co/functions/v1/mp-webhook`.

### 3. Gerar cupons vitalícios (SQL Editor do Supabase)

```sql
-- Exemplo: cupom de uso único sem expiração (ou defina max_uses / expires_at)
insert into public.activation_codes (code, max_uses, expires_at)
values ('COMPRIMI-VIP-2026', 1, null)
on conflict (code) do update
  set max_uses = 1,
      uses_count = 0,
      expires_at = null;
```

---

## Testes automatizados e empacotamento (`.zip`)

```bash
# Instalar as ferramentas de desenvolvimento (ESLint)
npm ci

# Executar os testes automatizados (Node native test runner)
npm test

# Gerar o pacote limpo para Chrome Web Store em dist/econo-farma-extension.zip
npm run pack

# Lint + testes + pacote + validação: o mesmo que o CI roda
npm run check
```

`npm run validate` confere o `manifest.json` (MV3, versão igual à do `package.json`, arquivos referenciados), se cada `import`, `src`/`href` e caminho interno aponta para um arquivo que entra no pacote, e se nenhum script é carregado de fora (proibido no MV3). Com `-- --zip <arquivo>`, confere também o conteúdo do `.zip`.

---

## CI/CD e release

| Workflow | Quando roda | O que faz |
| --- | --- | --- |
| [`ci.yml`](.github/workflows/ci.yml) | PR, push na `main`, manual | ESLint, actionlint, testes no Node 22 e 24, gera e valida o `.zip` (artefato por 14 dias) |
| [`codeql.yml`](.github/workflows/codeql.yml) | PR, push na `main`, toda segunda | Análise de segurança do JavaScript/TypeScript (inclui as Edge Functions) e dos workflows |
| [`release.yml`](.github/workflows/release.yml) | Nova tag `vX.Y.Z` enviada ao GitHub | Roda o CI, gera o `.zip` + SHA-256, atesta a proveniência, cria o GitHub Release e, com as credenciais configuradas, envia para a Chrome Web Store |
| [`cws-queue.yml`](.github/workflows/cws-queue.yml) | A cada 30 minutos ou manualmente | Tenta enviar a release com a tag de versão mais recente quando a loja libera a revisão |

O Dependabot abre PRs semanais para as GitHub Actions (fixadas por SHA) e para as dependências npm.

### Publicar uma versão

O push de commits na `main` roda as verificações. Para iniciar uma nova submissão à Chrome Web Store, crie e envie uma tag de versão.

```bash
npm ci
git switch main
git pull --ff-only
npm version patch   # ou minor / major: altera package.json e manifest.json, faz commit e cria a tag
git push origin main --follow-tags
```

Execute com a árvore de trabalho limpa, após integrar as alterações na `main`. O release falha se a tag, o `package.json` e o `manifest.json` não tiverem a mesma versão, ou se o commit da tag não estiver na `main`. Use versões numéricas, sem sufixos como `-beta`, e sempre maiores que a versão publicada na loja.

### Envio automático para a Chrome Web Store (opcional)

O job `chrome-web-store` envia o mesmo `.zip` do GitHub Release e o submete para revisão pela [API v2 da Chrome Web Store](https://developer.chrome.com/docs/webstore/using-api). Após aprovação, o Google publica automaticamente com a visibilidade já configurada na loja. A análise do Google continua obrigatória.

Configuração única pelo administrador:

1. No [Google Cloud Console](https://console.cloud.google.com/), ative a **Chrome Web Store API** e crie uma **conta de serviço**. Não é necessário atribuir papéis do projeto Google Cloud a ela.
2. Adicione o e-mail dessa conta de serviço em **Chrome Web Store Developer Dashboard → Conta → Conta de serviço**, conforme o [guia oficial](https://developer.chrome.com/docs/webstore/service-accounts).
3. Na conta de serviço, gere uma chave JSON. Em **GitHub → Settings → Secrets and variables → Actions → Secrets**, cadastre o conteúdo completo como `CWS_SERVICE_ACCOUNT_JSON`. Não salve essa chave no repositório nem dentro da extensão.
4. Na aba **Variables**, configure `CWS_PUBLISHER_ID` (ID em **Publisher → Settings** da loja) e `CWS_EXTENSION_ID` (`flaoodkmncdnjopciiahjjodpfodpelm`).
5. Crie o environment `chrome-web-store` em **Settings → Environments**, sem revisores obrigatórios para permitir o envio automático por tag.
6. Depois de configurar o acesso, defina a variable de **repositório** `CWS_PUBLISH` como `true`. Enquanto estiver ausente ou `false`, as tags geram apenas o GitHub Release.

Se já houver integração OAuth, é possível usar os três secrets `CWS_CLIENT_ID`, `CWS_CLIENT_SECRET` e `CWS_REFRESH_TOKEN` no lugar do JSON. Se o JSON estiver presente, ele tem prioridade. Credenciais e IDs também podem ficar no environment `chrome-web-store`; o sinalizador `CWS_PUBLISH` deve ficar no repositório.

O envio possui limite de tempo, espera o processamento assíncrono do ZIP e só submete após o upload concluir. Uma reexecução reconhece a versão já publicada ou em revisão. Se outra versão ocupar a fila de revisão, o workflow agendado tenta enviar a release já marcada quando a loja liberar a fila. Os envios à loja são serializados para não disputar o mesmo rascunho.

Para acompanhar, abra **Actions → Release → Chrome Web Store**. Se faltar configuração, o job informa os nomes das variáveis ausentes. Não é preciso compartilhar as chaves com quem cria as tags.

---

## Privacidade e transparência

- **Política pública:** [`privacy.html`](privacy.html) / [vitorluizpaz.github.io/econofarma-privacy](https://vitorluizpaz.github.io/econofarma-privacy/).
- **Dados locais:** o PDF ou imagem da receita não sai do navegador. Apenas os termos dos medicamentos e o CEP são consultados nas farmácias marcadas.
- **Aviso informativo:** a sinalização SUS/RENAME/REMUME/Farmácia Popular utiliza base de referência informativa — confirme critérios de dispensação, prescrição e preços finais (sem frete) diretamente na farmácia.

---

## Licença

Copyright 2026 Vitor Luiz Paz.

Distribuído sob a **Creative Commons Atribuição-NãoComercial 4.0 Internacional** (`CC-BY-NC-4.0`). O texto completo está em [LICENSE](LICENSE) e em <https://creativecommons.org/licenses/by-nc/4.0/legalcode.pt>.

- **Permite:** copiar, redistribuir, adaptar e modificar o código apenas para fins **não comerciais**.
- **Exige:** atribuir os devidos créditos ao autor, incluir link para a licença e indicar alterações realizadas.
- **Proíbe:** uso com finalidade principalmente comercial ou compensação financeira sem autorização prévia do titular dos direitos.

O pacote gerado por `npm run pack` já inclui o arquivo `LICENSE`.

### Verificação da importação de receitas

- `npm run vendor:receipts`: atualiza as cópias locais das bibliotecas com as versões fixadas no lockfile (incluindo licenças).
- `npx playwright install chromium` e `npm run test:browser`: testes reais em Chrome com a extensão carregada, OCR de PNG/JPEG, PDF digital/escaneado/misto e limpeza persistente da receita. Não acessam contas reais.
- `npm test`: regressões de sincronização, persistência e parser.
