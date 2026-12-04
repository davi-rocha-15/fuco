# P27a: vídeos animados na agenda

```bash
fuco animados importar            # padrão: ~/fuco-videos/saida e $MEDIA_ROOT (só admin)
fuco animados importar --dir <pasta> --midia <MEDIA_ROOT>
```

- **Entrada:** cada `*.mp4` com o `.txt` ao lado (`Modelo:` A/B/C/D ou o nome, `IDs:` produtos, o 1º é o principal; depois de uma linha vazia, a legenda sugerida).
- **Validação:** ffprobe (9:16, ≤ 60 s, H.264 + AAC); todos os produtos aprovados e vigentes (versão mais nova aprovada); legenda sugerida no Revisor (promessa, preço, link, emoji, #publi, "Feito com IA").
- **Disco:** `MEDIA_ROOT/produtos/<principal>/video/<sha256>.mp4`. Importar de novo o mesmo arquivo não duplica (sha256). Recusado pelo Core: a cópia sai.
- **Aprovação:** no fim, UM pacote no Telegram "Lote de N vídeos animados": ✅ Aprovar todos / 👀 Ver um a um (cada vídeo com Aprovar / Reprovar). Lote que não saiu volta no planejador (de hora em hora).
- **Agenda:** aprovados entram no planejador por canal (`config/agenda.json` → `animados.canais`: Reels, Shorts, TikTok assistido). O mesmo vídeo não repete no mesmo canal. Mix (`animados.porDia`): Reels 2 animados + 1 V2; Shorts e TikTok 1 + 1, enquanto houver dos dois na fila.
- **Na hora de publicar:** recheck (≤ 60 min) de TODOS os produtos do vídeo; algum falhou ou mudou de preço → não publica e avisa no Telegram (1 por vídeo, canal, motivo e dia). Preço mudou: o produto pede reaprovação como sempre; reaprovado, o vídeo volta sozinho. Legenda montada agora: nome e preço de cada produto, "Conferido hoje às HH:MM. Preço pode mudar.", "Link na bio", #publi, "Feito com IA". WhatsApp (se um dia entrar em `animados.canais`): 1 link só, o do principal.
