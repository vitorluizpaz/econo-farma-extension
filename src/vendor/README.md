# Leitura local de receitas

Código e modelos distribuídos com a extensão, sem chamadas a CDN:

- PDF.js (`pdfjs-dist` 5.4.624), build legacy: texto por posicionamento, fontes e renderização de páginas escaneadas. Apache-2.0, licenças dos decodificadores/fontes nas subpastas.
- Tesseract.js 6.0.1 e Tesseract.js-core 6.1.2 (LSTM com/sem SIMD). Apache-2.0. Os builds `.wasm.js` incluem o WebAssembly.
- `@tesseract.js-data/por` 1.0.0, modelo português `4.0.0/por.traineddata.gz`, do projeto tessdata (Apache-2.0).

Versões e integridade das fontes no package-lock.json. Para reproduzir: `npm ci && npm run vendor:receipts`.
Os arquivos de licença originais estão incluídos. Bundles minificados são excluídos do lint e da análise de imports do código próprio; o teste de integridade compara cada byte com os pacotes instalados pelo lockfile.
