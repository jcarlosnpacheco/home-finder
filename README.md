# Home Finder Bot

Bot em Node.js + TypeScript para monitorar casas **Single-Family** à venda via **Redfin** em qualquer região configurável dos EUA (pré-configurado com 4 regiões da grande Orlando, FL), calcular a parcela mensal real estimada (**PITI + HOA** em **FHA** e **Convencional**), enviar alertas interativos no **Telegram** com link direto do **Redfin**, link do **Zillow** e botão de compartilhamento no **WhatsApp**, além de expor um servidor **HTTP + MCP** autenticado via Bearer Token.

---

## Arquitetura do Projeto

```text
config/
  regions.json          # Regiões monitoradas + alíquotas/seguros e fallbacks
src/
  types.ts              # Contratos TypeScript compartilhados
  config/
    env.ts              # Loader de variáveis de ambiente (.env)
    regions.ts          # Validador Zod + fallback de defaults para regiões
  db/
    schema.ts           # Schema SQLite (better-sqlite3) com criação automática do diretório pai
    repository.ts       # Repositório de filtros, regiões, listagens (duplicatas + Price Drop) e status
  redfin/
    client.ts           # Cliente Redfin (gis-csv / gis) com headers de navegador e backoff em 403/429
    parser.ts           # Parser robusto CSV e JSON ({}&&) filtrando Single-Family
    zillow.ts           # Gerador de URLs Zillow (/homes/<endereco>_rb/)
    mocks.ts            # Mocks realistas para testes e desenvolvimento offline
  calculator/
    mortgage.ts         # Cálculo de parcela FHA (3.5% + UFMIP + MIP) e Convencional (3% + PMI)
  scheduler/
    poller.ts           # Agendador a cada 45 min na janela 08:00–21:00 (America/New_York)
  bot/
    formatter.ts        # Mensagens HTML, Inline Keyboards e link de share no WhatsApp
    telegram.ts         # Bot grammy (/start, /filtros, /buscar, /status, /regioes)
  mcp/
    tools.ts            # Tools MCP: search_listings, get_filters, update_filters, estimate_mortgage
  server/
    app.ts              # Express: GET /health e POST /mcp (JSON-RPC 2.0 + Bearer auth)
  index.ts              # Entrypoint principal
tests/                  # Suíte completa em Vitest
render.yaml             # Render Blueprint pronto para deploy
```

---

## Setup Local

### 1. Pré-requisitos
- Node.js `>= 20` (testado com Node 22)
- npm

### 2. Instalação e configuração
```bash
npm install
cp .env.example .env
```

Edite o `.env` com suas credenciais:
- `TELEGRAM_BOT_TOKEN`: token obtido no [@BotFather](https://t.me/BotFather)
- `TELEGRAM_CHAT_ID`: ID do chat/grupo que receberá os alertas
- `DB_PATH`: caminho do arquivo SQLite (padrão `./data/bot.sqlite`; o diretório pai é criado automaticamente)
- `POLL_INTERVAL_MINUTES`: intervalo entre buscas (padrão `45`)
- `TIMEZONE`: fuso da janela de busca `08:00–21:00` (padrão `America/New_York`)
- `MCP_AUTH_TOKEN`: token secreto para autenticar chamadas `POST /mcp`
- `REDFIN_USE_MOCKS`: defina `true` para testar localmente sem bater no Redfin

### 3. Comandos disponíveis
```bash
npm run dev        # Executa em modo desenvolvimento com hot-reload (tsx watch)
npm run typecheck  # Verifica tipos TypeScript (tsc --noEmit)
npm run build      # Compila para dist/
npm start          # Roda a versão compilada (dist/index.js)
npm test           # Executa toda a suíte Vitest
```

---

## Como Adicionar Novas Regiões (qualquer área dos EUA)

O monitor não é restrito a Orlando. Todas as áreas ficam em `config/regions.json`.

Cada região aceita:
- `id`: identificador único em slug (ex: `"tampa-westchase"`)
- `name`: nome legível exibido no Telegram e MCP
- `poly` **ou** `redfinRegionId`:
  - `poly`: polígono/caixa de coordenadas no formato `lat lng,lat lng,...` (ex: `"28.03 -82.63,28.03 -82.56,28.08 -82.56,28.08 -82.63,28.03 -82.63"`). O cliente converte automaticamente `lat lng` dos EUA para a ordem esperada pelo Redfin (`lng lat`).
  - `redfinRegionId` (e opcionalmente `redfinRegionType`, padrão `6` para cidade, `2` para ZIP, `5` para condado).
- `state` e `county`: usados para exibição e referência fiscal.
- `estimatedTaxRate` *(opcional)*: alíquota efetiva anual pós-compra (ex: `0.0115` = 1.15%). O cálculo sempre recalcula o imposto sobre o preço do imóvel (ignorando imposto defasado do anúncio).
- `estimatedInsuranceAnnual` *(opcional)*: seguro anual estimado em USD.
- `enabled` *(opcional, padrão `true`)*: estado inicial ao sincronizar no SQLite.

Se `estimatedTaxRate` ou `estimatedInsuranceAnnual` forem omitidos, o sistema usa automaticamente os valores em `defaults` no topo de `config/regions.json`.

Exemplo adicionando Austin, TX sem informar imposto/seguro específicos (usando fallback de `defaults`):

```json
{
  "id": "austin-north",
  "name": "North Austin / Cedar Park",
  "poly": "30.45 -97.85,30.45 -97.72,30.54 -97.72,30.54 -97.85,30.45 -97.85",
  "state": "TX",
  "county": "Williamson",
  "enabled": true
}
```

Após editar `config/regions.json`, reinicie o serviço; novas regiões aparecerão automaticamente em `/regioes`.

---

## Uso do Bot Telegram e Servidor MCP

### Comandos do Telegram
- `/start` — Boas-vindas e lista de comandos
- `/filtros` — Exibe filtros ativos e botões inline para alterar:
  - Teto mensal (`$2800`, `$3000`, `$3200`, `$3400`)
  - Taxa simulada (`5.25%`, `6.00%`, `6.75%`)
  - Tipo de financiamento (`FHA 3.5%`, `Conv 3%`)
  - HOA máximo (`$150`, `$200`, `$250`, `Sem limite`)
  - Ano mínimo (`2020+`, `2015+`, `2005+`, `Qualquer`)
  - Pausar/Retomar alertas e Buscar Agora
- `/regioes` — Liga/desliga cada região de `config/regions.json`
- `/buscar` — Executa uma varredura imediata
- `/status` — Mostra janela de busca, intervalo, último ciclo e eventuais bloqueios

### Endpoints HTTP & MCP
- `GET /health` — Healthcheck JSON público (usado pelo Render)
- `POST /mcp` — Endpoint JSON-RPC 2.0 protegido por `Authorization: Bearer <MCP_AUTH_TOKEN>` expondo:
  - `search_listings`
  - `get_filters`
  - `update_filters`
  - `estimate_mortgage`

---

## Deploy no Render (Blueprint)

Este repositório já inclui `render.yaml` na raiz configurado para Node.js:
- `buildCommand: npm install && npm run build`
- `startCommand: npm start`
- `healthCheckPath: /health`
- `MCP_AUTH_TOKEN` gerado automaticamente (`generateValue: true`)

### Passos para publicar:
1. Suba o repositório para o GitHub (`jcarlosnpacheco/home-finder`).
2. No painel do Render, clique em **New +** -> **Blueprint** e selecione o repositório `home-finder`.
3. Preencha as variáveis secretas solicitadas (`TELEGRAM_BOT_TOKEN` e `TELEGRAM_CHAT_ID`) e confirme o deploy.
4. *(Opcional — plano Starter+)*: para persistir o banco SQLite entre deploys, altere `plan: starter`, mude `DB_PATH` para `/data/bot.sqlite` e descomente o bloco `disk` em `render.yaml`.
