# P27c: fábrica de animados (timer diário às 03h)

Todo dia às 03:00 (America/Bahia) o timer `fuco-animados.timer` roda `fuco animados fabrica --max 20`:

1. `fuco animados insumos`: produtos aprovados e vigentes com foto → `~/fuco-videos/insumos/produtos.json` + `fotos/<id>.jpg` (marca, ganchos e aberturas ficam).
2. `cd ~/fuco-videos && node src/cli.js novos --max 20`, sem `ANTHROPIC_API_KEY` no ambiente.
3. `fuco animados importar`: o lote novo vai ao Telegram ("Aprovar todos" / "Ver um a um"); com a flag `aprovacao_automatica` ligada, entra direto na agenda e o aviso diz isso.

Avisos no Telegram (1 por motivo por dia): render falhou (saída ≠ 0, falha no resumo, sem resumo), 0 vídeo com produto novo disponível, importação falhou.

## Instalar (usuário davi)

```bash
mkdir -p ~/.config/fuco ~/.config/systemd/user
# FUCO_URL=http://127.0.0.1:<CORE_PORT>, FUCO_KEY=<ADMIN_KEY>, MEDIA_ROOT=<pasta de mídia> (chmod 600)
cp infra/systemd/fuco-animados.{service,timer} ~/.config/systemd/user/
systemctl --user daemon-reload && systemctl --user enable --now fuco-animados.timer
systemctl --user start fuco-animados.service   # rodar agora
journalctl --user -u fuco-animados.service -n 50
```

O CLI roda de `~/fuco/apps/cli` (o `dist` do build): depois de um merge, `pnpm build`.
