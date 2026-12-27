import { randomBytes, createHash } from "node:crypto";

const accessKey = randomBytes(32).toString("base64url");
const accessKeyHash = createHash("sha256").update(accessKey, "utf8").digest("base64url");

console.log("Create these Worker credentials locally. Do not commit or share either value.");
console.log("OPERATOR_ACCESS_KEY=" + accessKey);
console.log("OPERATOR_ACCESS_KEY_HASH=" + accessKeyHash);
