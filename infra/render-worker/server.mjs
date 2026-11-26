// Esqueleto do render-worker (P02). A fila de render entra na Task P09.
import { createServer } from "node:http";

createServer((req, res) => {
  if (req.method === "GET" && req.url === "/health") {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ status: "ok" }));
    return;
  }
  res.writeHead(404).end();
}).listen(8000, "0.0.0.0", () => {
  console.log(JSON.stringify({ service: "render-worker", msg: "ouvindo na 8000" }));
});
