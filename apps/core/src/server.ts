import Fastify, { type FastifyInstance, type FastifyServerOptions } from "fastify";

export function buildServer(opts: FastifyServerOptions = {}): FastifyInstance {
  // Logs em JSON (pino, embutido no Fastify).
  const app = Fastify({ logger: true, ...opts });

  app.get("/health", async () => ({ status: "ok" as const }));

  return app;
}
