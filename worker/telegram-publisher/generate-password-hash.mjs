import { randomBytes, pbkdf2Sync } from "node:crypto";
import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";

const io = createInterface({input:stdin,output:stdout});
try {
  const password = await io.question("Enter a strong operator password (input is visible): ");
  if (password.length < 14 || password.length > 256) throw new Error("Use 14–256 characters.");
  const salt = randomBytes(24);
  const hash = pbkdf2Sync(password,salt,600000,32,"sha256");
  console.log("\nSet these as Cloudflare Worker secrets (do not commit them):");
  console.log("OPERATOR_PASSWORD_SALT="+salt.toString("base64"));
  console.log("OPERATOR_PASSWORD_HASH="+hash.toString("base64"));
} finally { io.close(); }