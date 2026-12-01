# NovAI$ 2.0

Gestão financeira pessoal e do casal. Aplicação estática para GitHub Pages com Google Auth e Firebase Realtime Database. O código é servido diretamente pelo navegador e não exige build, API de IA ou assinatura nova.

- [Auditoria, entregas por etapa e validação](docs/novais-v2.md)
- [Importação e exportação para o ChatGPT](docs/chatgpt.md)

## Desenvolvimento com dados fictícios

Execute os testes financeiros com Node.js 22 ou superior.

```sh
node --test --test-isolation=none tests/*.test.js
```

Em um terminal, inicie Auth e Realtime Database no Firebase Emulator Suite. Use Java 21 e o projeto de demonstração.

```sh
npx firebase-tools@14.27.0 emulators:start --config emulator/firebase.json --project demo-novais --only auth,database
```

Em outro terminal, sirva os arquivos em loopback. Abra `http://127.0.0.1:4310/`. A origem local seleciona automaticamente os emuladores.

```sh
python -m http.server 4310 --bind 127.0.0.1
```

Para executar a integração automatizada, mantenha os emuladores ligados. Instale Playwright localmente e use um Chromium compatível. O teste serve o aplicativo no caminho `/novais-finance/`, cria UIDs fictícios e bloqueia destinos externos além dos CDNs estáticos.

```sh
npm install --no-save --no-package-lock playwright
npx playwright install chromium
node tests/emulator.cjs
```

Quando os CDNs estiverem inacessíveis no navegador de testes, defina `NOVAIS_CDN_FIXTURES` para um diretório que contenha cópias locais de `firebase-app-compat.js`, `firebase-auth-compat.js`, `firebase-database-compat.js` da versão 9.23.0 e `chart.umd.min.js` da versão 4.4.0, a partir das URLs fixadas no HTML. Para usar o Chromium já instalado, defina `NOVAIS_CHROMIUM` com o caminho do executável.

## Revisão e publicação

A branch de revisão é `feature/novais-v2`. O projeto Firebase e o endereço atual do GitHub Pages continuam configurados no aplicativo. Valide a atualização e as regras do Firebase antes de aprovar o merge. Os arquivos da pasta `emulator/` destinam-se exclusivamente aos testes locais.
