#!/usr/bin/env node
import { randomBytes, pbkdf2Sync } from "node:crypto";
import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";

const rl = createInterface({ input: stdin, output: stdout });
try {
  const password = await rl.question("Choose a strong admin password (input is visible): ");
  if (password.length < 16) throw new Error("Use at least 16 characters.");
  const salt = randomBytes(16);
  const hash = pbkdf2Sync(password, salt, 600000, 32, "sha256");
  stdout.write("\nSet these as Cloudflare Worker secrets (do not commit them):\n");
  stdout.write("ADMIN_PASSWORD_SALT=" + salt.toString("base64") + "\n");
  stdout.write("ADMIN_PASSWORD_HASH=" + hash.toString("base64") + "\n");
} finally {
  rl.close();
}
