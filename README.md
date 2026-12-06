# FarmaEconomia — Extensão Chrome (Comparador de Receitas)

Extensão **Chrome Manifest V3** para comparar o preço da sua receita inteira por CEP entre as principais redes de farmácias, aproveitando a **sessão já logada no seu Chrome** (descontos de laboratório / PBM na **Panvel** e **Droga Raia**) e exibindo a indicação de cobertura no **SUS (RENAME 2024 / CEAF-SC)**.

## Funcionalidades

- **Painel Lateral (Side Panel MV3) com receita editável:** já vem pré-carregado com os 8 medicamentos de referência (com opção de ativar/desativar itens, alterar quantidades de caixas, restaurar a lista padrão ou adicionar novos medicamentos com dosagem, forma farmacêutica, embalagem, laboratório preferido e marcação SUS).
- **APIs regionais VTEX em paralelo (via CEP):**
  - Drogaria Catarinense (`drogariacatarinense.com.br`)
  - Preço Popular (`precopopular.com.br`)
  - Farmácias São João (`saojoaofarmacias.com.br`)
  - Pague Menos (`paguemenos.com.br`)
- **Sessão logada do próprio usuário (PBM / CPF) em abas reais do Chrome:**
  - Panvel (`panvel.com`)
  - Droga Raia (`drogaraia.com.br`)
  - Nenhuma senha é armazenada ou enviada para servidores externos: você faz login diretamente no site da farmácia no seu Chrome e a extensão lê apenas os preços exibidos na busca.
- **Correspondência exata de embalagem, dosagem e laboratório:** bloqueia falsos positivos comuns (ex.: caixa com 30 cps no lugar de 60 cps, textos promocionais como `"60% de desconto"` ou `"60 minutos"`, e respeita marca exigida como **Medley** na Pregabalina 150mg).
- **Relatório HTML completo + exportação:** abre o comparativo estilizado remédio a remédio em nova aba e permite baixar um `.html` autocontido com tabela matricial, gráficos de barras por item, plano de compra recomendado e seção de cobertura SUS.

## Receita padrão pré-carregada

1. **Carbolitium CR 450mg** — 60 comprimidos *(SUS: Lítio 300mg na RENAME Básica)*
2. **Divalcon ER 500mg** — 60 comprimidos *(SUS: Ácido valproico / Valproato de sódio na RENAME Básica)*
3. **Aristab 10mg** — 60 comprimidos
4. **Quera LP 0,375mg** — 30 comprimidos *(SUS: Pramipexol 0,125/0,25/1mg no CEAF/SC — PCDT Parkinson)*
5. **Alenthus XR 75mg** — 30 cápsulas
6. **Alenthus XR 37,5mg** — 30 cápsulas
7. **Velija 60mg** — 60 cápsulas
8. **Pregabalina 150mg (Medley)** — 30 cápsulas

## Como instalar no Chrome (Zero Build)

1. Abra `chrome://extensions` no Google Chrome.
2. Ative o **Modo do desenvolvedor** (canto superior direito).
3. Clique em **Carregar sem compactação** (*Load unpacked*).
4. Selecione a pasta `farma-economia-extension`.
5. Clique no ícone da extensão **FarmaEconomia** na barra do Chrome para abrir o painel lateral.
6. Opcional (para desconto de laboratório): clique em **Abrir Panvel (Login/CEP)** e **Abrir Droga Raia (Login/CEP)**, faça login uma única vez e depois clique em **Comparar Preços Agora**.

## Testes automatizados

```bash
npm test
```

Executa a suíte nativa com `node --test` validando manifesto MV3, ícones, regras de correspondência (30 vs 60 cps, dosagem, laboratório), extração DOM/JSON-LD, cliente VTEX regional, resumo ótimo e sanitização do HTML gerado.

## Licença

Apache-2.0 — consulte [LICENSE](LICENSE).
