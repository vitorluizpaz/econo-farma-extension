# FarmaEconomia — Extensão Chrome (Comparador de Receitas)

Extensão **Chrome Manifest V3** para comparar o preço da sua receita inteira por CEP entre grandes redes de farmácias do Brasil, aproveitando a **sessão já logada no seu Chrome** (descontos de laboratório / PBM) e exibindo **automaticamente** quais itens constam no **SUS**, na **RENAME** e no **Alto Custo (CEAF)**.

## Funcionalidades

- **Painel Lateral (Side Panel MV3) com receita editável:** já vem pré-carregado com os 8 medicamentos de referência (com opção de ativar/desativar itens, alterar quantidades de caixas, zerar a lista ou adicionar novos medicamentos com dosagem, forma farmacêutica, embalagem e laboratório preferido).
- **Upload de Receita Digital (PDF ou Imagem c/ QR Code):** leia localmente PDFs digitais (Memed, CFM, etc.) e imagens com QR Code via `BarcodeDetector` nativo do Chrome — sem enviar dados de saúde para servidores externos — com extração automática dos medicamentos e classificação no SUS.
- **Classificação automática SUS / RENAME / Alto Custo (sem seleção manual):** ao final da comparação (tanto no Painel Lateral quanto no HTML exportado), a extensão agrupa automaticamente cada item em:
  - **SUS • RENAME Básica (UBS)** *(ex.: Lítio 300mg, Ácido Valproico/Valproato, Fluoxetina, Carbamazepina, Levodopa, Amitriptilina etc.)*
  - **Alto Custo • CEAF / RENAME** *(ex.: Pramipexol via CEAF/Parkinson, Quetiapina, Olanzapina, Risperidona, Clozapina, Lamotrigina, Topiramato, Levetiracetam etc.)*
  - **Fora da RENAME / Alto Custo** *(ex.: Aripiprazol, Venlafaxina, Duloxetina, Pregabalina, Sertralina etc.)*
- **Seleção dinâmica de redes pelo CEP:** ao informar o CEP (ex.: `80010-000` Curitiba/PR, `88010-000` Florianópolis/SC, `01310-000` São Paulo/SP, `20040-002` Rio de Janeiro/RJ, `30130-000` Belo Horizonte/MG), a extensão exibe automaticamente as redes atuantes naquela UF/região:
  - **APIs regionais VTEX em paralelo:** Drogarias Pacheco, Drogaria São Paulo, Drogaria Catarinense, Preço Popular, Farmácias São João, Drogaria Venancio, Farmácia Indiana, Extrafarma e Pague Menos.
  - **Abas logadas do seu Chrome (PBM / CPF):** Farmácias Nissei, Panvel, Droga Raia, Drogasil e Drogaria Araujo.
- **Correspondência exata de embalagem, dosagem e laboratório:** bloqueia falsos positivos (ex.: caixa com 30 cps no lugar de 60 cps, promoções de `"60%"` / `"60 min"`, e respeita marca exigida como **Medley** na Pregabalina 150mg).
- **Relatório Completo + Exportação em PDF/HTML:** ao concluir a busca (com aviso sonoro suave), o painel lateral habilita os botões **Abrir Comparativo Completo ↗** e **Exportar PDF** (também é possível baixar o `.html` autocontido no topo do relatório).

## Como instalar no Chrome (Zero Build)

1. Abra `chrome://extensions` no Google Chrome (116+).
2. Ative o **Modo do desenvolvedor** (canto superior direito).
3. Clique em **Carregar sem compactação** (*Load unpacked*).
4. Selecione a pasta `farma-economia-extension`.
5. Clique no ícone da extensão **FarmaEconomia** na barra do Chrome para abrir o painel lateral, informe o seu **CEP**, faça login uma vez nas lojas de aba PBM que desejar (ex.: Nissei, Panvel, Droga Raia) e clique em **Comparar Preços Agora**.

## Gerar pacote `.zip` para Chrome Web Store

```bash
npm run pack
```

O arquivo pronto para envio ao painel da Chrome Web Store é gerado em `dist/farma-economia-extension.zip`.

## Testes automatizados

```bash
npm test
```

## Licença

Copyright 2026 Vitor Luiz Paz.

Distribuído sob a **Creative Commons Atribuição-NãoComercial 4.0 Internacional** (CC BY-NC 4.0, SPDX: `CC-BY-NC-4.0`). O texto completo está em [LICENSE](LICENSE) e em <https://creativecommons.org/licenses/by-nc/4.0/legalcode.pt>.

- **Permite:** copiar, redistribuir, adaptar e modificar o código, só para fins **não comerciais**.
- **Exige:** dar o crédito ao autor, incluir um link para a licença e indicar se você fez alterações.
- **Proíbe:** uso com finalidade principalmente comercial ou de compensação financeira (por exemplo, vender a extensão ou um derivado dela) sem autorização prévia do titular.
- **Não oferece:** garantia de qualquer tipo, nem licença de patentes ou de marcas.

Para uso comercial, fale com o titular dos direitos.

O pacote gerado por `npm run pack` já inclui o arquivo `LICENSE`.

## Teste
Teste de acesso do repositório