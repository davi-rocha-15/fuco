# Evolution API (WhatsApp não oficial)

**Verificado em:** 2026-11-26, revisto em 2026-12-01 (P14) · **Versão-alvo:** `v2.3.8` (última estável; a spec OpenAPI da doc diz 2.3.7) · **Status:** ✅ endpoints principais; ⚠️ payload do evento de desconexão não confirmado

> A doc antiga `doc.evolution-api.com` está fora do ar (404). A doc nova é `docs.evolutionfoundation.com.br`. O repositório mudou para `evolution-foundation/evolution-api`.

## Fontes
- https://docs.evolutionfoundation.com.br/llms.txt (índice)
- https://docs.evolutionfoundation.com.br/evolution-api/send-media-message.md
- https://docs.evolutionfoundation.com.br/api-reference/openapi/Evolution-API/message.yaml
- https://docs.evolutionfoundation.com.br/api-reference/openapi/Evolution-API/group.yaml
- https://docs.evolutionfoundation.com.br/api-reference/openapi/Evolution-API/events.yaml
- https://docs.evolutionfoundation.com.br/evolution-api/get-connection-state.md
- https://docs.evolutionfoundation.com.br/evolution-api/set-webhook.md e `get-webhook.md`
- https://docs.evolutionfoundation.com.br/evolution-api/configuration/webhooks.md
- https://docs.evolutionfoundation.com.br/licensing/index.md
- https://raw.githubusercontent.com/evolution-foundation/evolution-api/main/LICENSE
- https://github.com/evolution-foundation/evolution-api (README, releases, `docker-compose.yaml`, `.env.example`)

## Instalação
- Imagem: `evoapicloud/evolution-api:v2.3.8`. Porta `8080`.
- Dependências: Postgres (o compose oficial usa 15) e Redis.
- Variáveis essenciais: `AUTHENTICATION_API_KEY`, `DATABASE_PROVIDER=postgresql`, `DATABASE_CONNECTION_URI=postgresql://user:pass@postgres:5432/evolution?schema=evolution_api`, `SERVER_URL`, `CACHE_REDIS_ENABLED=true`, `CACHE_REDIS_URI`.
- Telemetria ligada por padrão (`TELEMETRY_ENABLED=true`) → desligar.
- ⚠️ **2.4.0+:** exige **ativação de licença** (tier community, grátis) no primeiro acesso. A ativação coleta e-mail, telefone, versão e UUID, e manda heartbeat com telemetria e IP. Sem ativação, as rotas de negócio respondem `503 LICENSE_REQUIRED` (notas do 2.4.0-rc1). A página de licenciamento diz que instalações antigas "continuam funcionando". **Ficar na 2.3.8 por enquanto.**

## Enviar foto + legenda ao grupo
```
POST /message/sendMedia/{instanceName}
apikey: <AUTHENTICATION_API_KEY ou token da instância>
Content-Type: multipart/form-data
  number    = <JID do grupo, ex. 120363123456789012@g.us>   (formato @g.us: provável, não explícito na spec)
  mediatype = image
  media     = <arquivo binário>
  caption   = <legenda com o link>
  fileName  = foto.jpg
```
- A spec 2.3.7 declara `media` como **arquivo binário (multipart)**. Não cita URL, base64 nem `mimetype`. Resposta: `MessageResponse` {`key`, `message`, `status`}, sem exemplo de `key.id` (o Core guarda `key.id` se vier).
- ⚠️ **Divergência da doc (P14, 2026-12-01):** na 2.3.8 o binário vai no campo **`file`**, não `media`. A rota usa `multer.single("file")` (conferido no `dist/main.js` da imagem); com `media` ela responde `500 {"message":"Unexpected field"}` e nada é enviado.
- **P14:** o Core manda `number` (JID do grupo), `mediatype=image`, `file`, `caption` e `fileName` (`apps/core/src/channels/evolution.ts`). Sem retry no envio (repetir pode duplicar a mensagem).

## Instância (P14)
- `POST /instance/create` JSON `{instanceName, qrcode, integration}` → 201 com `qrcode.base64` (`data:image/png;base64,...`). A doc não lista os valores de `integration`; o exemplo de resposta mostra `WHATSAPP-BAILEYS`, que foi o usado.
- `GET /instance/connect/{instanceName}` → `{pairingCode, code, base64, count}`: novo QR quando o anterior expira. Parâmetro `number` (pareamento por código) **não documentado**.
- `GET /instance/fetchInstances` → `[{instance: {instanceName, status, qrcode, connectionStatus}}]`. **Não documenta** o número conectado.
- Instância da Fuçô: `fuco` (`EVOLUTION_INSTANCE`), pareada só com o chip dedicado.

## Grupos
- `GET /group/findGroupInfos/{instanceName}?groupJid=...` e `GET /group/participants/{instanceName}?groupJid=...`. JID no campo `id` (ex.: `...@g.us`).
- ⚠️ `fetchAllGroups` **não está documentado** na doc nova (conferido de novo em 2026-12-01). Com autorização do Davi, foi chamado **uma vez, à mão** (`GET /group/fetchAllGroups/fuco?getParticipants=false`, só leitura) para achar os JIDs; respondeu uma lista `[{id, subject, size, owner, ...}]`. O código do Core não usa essa rota. O JID de cada grupo é lido uma vez (pelo Manager) e guardado no `.env` como `WHATSAPP_GRUPO_TESTE_ID` e `WHATSAPP_GRUPO_ID`.

## Estado da conexão
- `GET /instance/connectionState/{instanceName}` → `{"instance": {"instanceName": "...", "state": "open|close|connecting"}}`.

## Webhook (desconexão)
- `POST /webhook/set/{instanceName}` com JSON `{enabled, url, events: ["CONNECTION_UPDATE", ...], headers, base64}`.
  - A página de configuração usa `webhook_by_events` / `webhook_base64` (snake_case), e o `find` devolve `webhookByEvents` (camelCase). Testar qual o servidor aceita.
- Evento `CONNECTION_UPDATE` existe. **O formato do payload (nome do campo do evento, `state`, `statusReason`) não está documentado.** Na P14: capturar 1 payload real (derrubar o chip de teste) e gravar como fixture.
- `LOGOUT_INSTANCE` não aparece na lista da doc nova (só como variável `WEBHOOK_EVENTS_LOGOUT_INSTANCE` no `.env.example`).
- **P14:** sem webhook. O Core consulta `connectionState` antes de cada envio e a cada 5 min (vigia) com o canal ligado.

## Licença
- Apache 2.0 **com condições extras**. O uso comercial é permitido, desde que:
  1. não se remova o logo/copyright **nos componentes de frontend** (Manager);
  2. **"Usage Notification Requirement":** o sistema que usa a Evolution precisa **mostrar um aviso claro de que usa a Evolution API**, visível para os administradores (documentação ou página de configurações).
- → **O Painel Fuçô precisa de um rodapé ou página "Sobre" dizendo que usa a Evolution API.**

## O que NÃO existe
- API para Canais ou Comunidades do WhatsApp: não documentada.
- `fetchAllGroups` na doc nova.
- Formato documentado do payload de `CONNECTION_UPDATE`.
