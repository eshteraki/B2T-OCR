import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { webcrypto } from "node:crypto";
if (!globalThis.crypto) globalThis.crypto = webcrypto;
const source = await readFile(new URL("./src/index.js", import.meta.url), "utf8");
const { default: worker } = await import("data:text/javascript;base64," + Buffer.from(source).toString("base64"));
const ORIGIN = "https://eshteraki.github.io";
const env = { ALLOWED_ORIGIN: ORIGIN };
const call = (path, init = {}) => worker.fetch(new Request("https://publisher.test"+path,{
  ...init, headers:{Origin:ORIGIN,...(init.headers||{})}
}),env);
let r = await call("/health",{method:"GET"});
assert.equal(r.status,200);
assert.equal((await r.json()).destination,"@forward2groups");
assert.equal(r.headers.get("access-control-allow-origin"),ORIGIN);
r = await call("/api/publish",{method:"POST",headers:{"content-type":"application/json"},body:"{}"});
assert.equal(r.status,410);
assert.equal((await r.json()).error,"direct_publish_disabled");
r = await call("/api/telegram/webhook",{method:"POST",headers:{"content-type":"application/json"},body:"{}"});
assert.equal(r.status,403);
r = await worker.fetch(new Request("https://publisher.test/health",{headers:{Origin:"https://attacker.example"}}),env);
assert.equal(r.status,403);
r = await call("/api/auth/login",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({password:"x"})});
assert.equal(r.status,503);
console.log("Telegram publisher route and fail-closed tests passed.");