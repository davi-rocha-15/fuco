import { buildServer } from "./server.js";

const port = Number(process.env.PORT ?? 8080);
const host = process.env.HOST ?? "0.0.0.0"; // dentro do container; a porta do host fica em 127.0.0.1

const app = buildServer();

for (const sig of ["SIGTERM", "SIGINT"] as const) {
  process.on(sig, () => {
    app.log.info({ sig }, "encerrando");
    void app.close().then(() => process.exit(0));
  });
}

app.listen({ port, host }).catch((err: unknown) => {
  app.log.error(err);
  process.exit(1);
});
