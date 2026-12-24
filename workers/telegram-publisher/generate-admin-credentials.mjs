#!/usr/bin/env node
import { randomBytes, pbkdf2Sync } from "node:crypto";
import { stdin, stdout } from "node:process";

if (!stdin.isTTY || !stdout.isTTY) {
  throw new Error("Run this script in an interactive local terminal.");
}
const askHidden = (prompt) => new Promise((resolve, reject) => {
  stdout.write(prompt);
  let value = "";
  const wasRaw = Boolean(stdin.isRaw);
  const cleanup = () => {
    stdin.setRawMode(wasRaw);
    stdin.pause();
    stdin.removeListener("data", onData);
  };
  const onData = (chunk) => {
    for (const ch of chunk.toString("utf8")) {
      if (ch === "\u0003") { cleanup(); stdout.write("\n"); reject(new Error("Cancelled.")); return; }
      if (ch === "\r" || ch === "\n") { cleanup(); stdout.write("\n"); resolve(value); return; }
      if (ch === "\u007f" || ch === "\b") { value = value.slice(0, -1); continue; }
      if (ch >= " " && ch !== "\u007f") value += ch;
    }
  };
  stdin.setRawMode(true);
  stdin.resume();
  stdin.on("data", onData);
});
const password = await askHidden("Choose a strong admin password (hidden input): ");
if (password.length < 16) throw new Error("Use at least 16 characters.");
const salt = randomBytes(16);
const hash = pbkdf2Sync(password, salt, 600000, 32, "sha256");
stdout.write("Set these as Cloudflare Worker secrets (do not commit them):\n");
stdout.write("ADMIN_PASSWORD_SALT=" + salt.toString("base64") + "\n");
stdout.write("ADMIN_PASSWORD_HASH=" + hash.toString("base64") + "\n");
