// Desfechos de um publicador real (P14) que o despacho trata de forma diferente de um erro comum.

/** A trava recusou o envio (silêncio, intervalo, teto do dia, texto fora do padrão): o item vira `skipped`. Nada saiu. */
export class EnvioRecusado extends Error {
  constructor(readonly motivo: string) {
    super(`envio recusado: ${motivo}`);
    this.name = 'EnvioRecusado';
  }
}

/** O canal não pode publicar (desconectado, erro de envio, destino inválido): o item vira `failed` e o canal pausa. */
export class CanalIndisponivel extends Error {
  constructor(readonly motivo: string) {
    super(`canal indisponível: ${motivo}`);
    this.name = 'CanalIndisponivel';
  }
}
