import { createServer } from "node:http";
import { readFileSync } from "node:fs";

const page = readFileSync(new URL("./portfolio.html", import.meta.url));
const port = Number(process.env.PORTFOLIO_TEST_PORT ?? 5180);
createServer((req, res) => {
  if (req.url !== "/") {
    res.writeHead(404).end();
    return;
  }
  res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" }).end(page);
}).listen(port, "127.0.0.1", () => console.log("Portfolio preview at http://127.0.0.1:" + port));
