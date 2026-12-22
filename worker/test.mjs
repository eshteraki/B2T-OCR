import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile(new URL("./index.js", import.meta.url), "utf8");
const moduleUrl = "data:text/javascript;base64," + Buffer.from(source).toString("base64");
const { default: worker } = await import(moduleUrl);

let nextChanges = 1;
let lastSql = "";
let lastValues = [];

const DB = {
  prepare(sql) {
    lastSql = sql;
    return {
      bind(...values) {
        lastValues = values;
        return {
          async run() {
            return { meta: { changes: nextChanges } };
          }
        };
      }
    };
  }
};

const env = { DB };
const health = await worker.fetch(new Request("https://worker.test/health"), env);
assert.equal(health.status, 200);
assert.equal((await health.json()).databaseConfigured, true);

const options = await worker.fetch(new Request("https://worker.test/api/usage", {
  method: "OPTIONS"
}), env);
assert.equal(options.status, 204);

const event = {
  event_id: "11111111-1111-4111-8111-111111111111",
  request_id: "22222222-2222-4222-8222-222222222222",
  event_type: "reserved",
  status: "reserved",
  image_count: 2,
  estimated_input_tokens: 0,
  reserved_output_tokens: 0,
  actual_input_tokens: null,
  actual_output_tokens: null,
  error_code: null,
  details: { phase: "user_started", engine: "PaddleOCR-browser" }
};

const accepted = await worker.fetch(new Request("https://worker.test/api/usage", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(event)
}), env);
assert.equal(accepted.status, 201);
assert.deepEqual(await accepted.json(), {
  success: true,
  recorded: true,
  event_id: event.event_id
});
assert.equal((lastSql.match(/\?/g) || []).length, lastValues.length);
assert.equal(lastValues.length, 12);
assert.match(lastSql, /NULL, NULL/);
assert.equal(lastValues[0], event.event_id);
assert.equal(lastValues[1], event.request_id);

nextChanges = 0;
const duplicate = await worker.fetch(new Request("https://worker.test/api/usage", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(event)
}), env);
assert.equal(duplicate.status, 200);
assert.equal((await duplicate.json()).recorded, false);

const invalid = await worker.fetch(new Request("https://worker.test/api/usage", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ ...event, event_type: "quota_exceeded" })
}), env);
assert.equal(invalid.status, 400);
assert.equal((await invalid.json()).error, "invalid_event_type");

console.log("Worker API tests passed.");
