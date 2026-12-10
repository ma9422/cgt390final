const assert = require("node:assert/strict");
const http = require("node:http");
const test = require("node:test");
const closet = require("../closet.json");
const stylingRules = require("../styling-rules");
const {
  SYSTEM_PROMPT,
  conflictExplanation,
  createServer,
  projectAllowedItems,
  ruleBasedPicks,
  validatePicks
} = require("../server");

stylingRules.setCloset(closet);

test("item sleeve, length, and coverage annotations use supported values", () => {
  for (const item of closet.items) {
    assert.ok(["female", "men"].includes(item.gender), item.id);
    assert.ok(["full", "moderate", "revealing"].includes(item.coverage), item.id);
    if (item.type === "top") assert.ok(["none", "short", "long"].includes(item.sleeve), item.id);
    else assert.equal("sleeve" in item, false, item.id);
    if (item.type === "bottom") assert.ok(["mini", "knee", "full"].includes(item.length), item.id);
    else assert.equal("length" in item, false, item.id);
  }
});

test("gender selection restricts outfit candidates to its closet", () => {
  const femaleItems = Object.values(stylingRules.allowedItems("Class", "female")).flat();
  const menItems = Object.values(stylingRules.allowedItems("Class", "men")).flat();
  assert.ok(femaleItems.length > 0);
  assert.ok(menItems.length > 0);
  assert.ok(femaleItems.every(item => item.gender === "female"));
  assert.ok(menItems.every(item => item.gender === "men"));
  assert.throws(() => stylingRules.allowedItems("Class", "other"), /Unknown closet gender/);
});

test("Interview candidates cannot violate its dress code", () => {
  const pools = stylingRules.allowedItems("Interview");
  assert.ok(pools.top.every(item => ["short", "long"].includes(item.sleeve)));
  assert.ok(pools.bottom.every(item => ["knee", "full"].includes(item.length)));
  assert.ok(Object.values(pools).flat().every(item => item.coverage !== "revealing" && item.formality >= 2));
  assert.ok(pools.top.every(item => item.id !== "black-buttoned-vest"));
  assert.ok(pools.bottom.every(item => !["black-lace-up-denim-shorts", "black-plaid-pleated-mini-skirt"].includes(item.id)));
});

test("Interview top swap candidates contain only dress-code-approved tops", () => {
  const interviewTopOptions = stylingRules.allowedItems("Interview").top;
  assert.ok(interviewTopOptions.length > 0);
  assert.ok(interviewTopOptions.every(item =>
    item.type === "top" &&
    ["short", "long"].includes(item.sleeve) &&
    item.formality >= 2 &&
    item.coverage !== "revealing"
  ));
});

test("Dinner excludes revealing items and Date keeps its lighter minimum formality", () => {
  const dinner = Object.values(stylingRules.allowedItems("Dinner")).flat();
  const date = Object.values(stylingRules.allowedItems("Date")).flat();
  assert.ok(dinner.every(item => item.coverage !== "revealing"));
  assert.ok(date.every(item => item.formality >= 2));
});

test("Class and Game Day keep their previous tag and formality candidate pools", () => {
  for (const occasion of ["Class", "Game Day"]) {
    const selected = closet.occasions.find(item => item.name === occasion);
    const pools = stylingRules.allowedItems(occasion, "female");
    for (const slot of closet.slots) {
      const expected = closet.items.filter(item =>
        item.gender === "female" &&
        item.type === slot.key &&
        item.occasions.includes(occasion) &&
        item.formality >= selected.formality[0] &&
        item.formality <= selected.formality[1]
      ).map(item => item.id);
      assert.deepEqual(pools[slot.key].map(item => item.id), expected);
    }
  }
});

test("model input projection contains allowed item fields only", () => {
  const pools = stylingRules.allowedItems("Interview");
  const projected = projectAllowedItems(pools);
  const allowedFields = ["id", "name", "type", "color", "sleeve", "length", "formality", "warmth"].sort();
  for (const items of Object.values(projected)) {
    for (const item of items) assert.deepEqual(Object.keys(item).sort(), allowedFields);
  }
  assert.ok(Object.values(projected).flat().every(item => !("img" in item) && !("alt" in item)));
});

test("model IDs are accepted only from their allowed slot and empty slots stay empty", () => {
  const pools = { ...stylingRules.allowedItems("Interview"), bottom: [] };
  const valid = ruleBasedPicks(pools);
  const response = { picks: valid, explanation: "I followed the dress code." };
  assert.equal(validatePicks(response, pools), true);

  const invalid = structuredClone(response);
  invalid.picks.find(pick => pick.slot === "top").itemId = "black-buttoned-vest";
  assert.equal(validatePicks(invalid, pools), false);
  assert.equal(valid.find(pick => pick.slot === "bottom").itemId, null);
});

test("stylist system prompt enforces the hard dress code and conflicts get a clear explanation", () => {
  assert.ok(SYSTEM_PROMPT.includes("The dress code is a hard constraint. Choose only from the provided items. If the user's request conflicts with the dress code, follow the dress code and say so in one sentence."));
  assert.match(conflictExplanation("Interview", "wear something revealing"), /interview dress code/i);
});

test("stylist endpoint sends only allowed item fields and falls back on a forbidden model ID", async () => {
  const server = createServer();
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  const originalFetch = global.fetch;
  const originalKey = process.env.GEMINI_API_KEY;
  const originalModel = process.env.GEMINI_MODEL;
  let geminiRequest;
  let geminiUrl;
  let geminiOptions;
  process.env.GEMINI_API_KEY = "test-key";
  delete process.env.GEMINI_MODEL;
  global.fetch = async (url, options) => {
    geminiUrl = url;
    geminiOptions = options;
    geminiRequest = JSON.parse(options.body);
    const invalid = ruleBasedPicks(stylingRules.allowedItems("Interview", "men"));
    invalid.find(pick => pick.slot === "top").itemId = "black-buttoned-vest";
    return {
      ok: true,
      json: async () => ({
        candidates: [{ content: { parts: [{ text: JSON.stringify({ picks: invalid, explanation: "A stylish interview look." }) }] } }]
      })
    };
  };

  try {
    const response = await new Promise((resolve, reject) => {
      const request = http.request({
        hostname: "127.0.0.1",
        port,
        path: "/api/stylist",
        method: "POST",
        headers: { "content-type": "application/json" }
      }, result => {
        const chunks = [];
        result.on("data", chunk => chunks.push(chunk));
        result.on("end", () => resolve({ status: result.statusCode, body: JSON.parse(Buffer.concat(chunks).toString("utf8")) }));
      });
      request.on("error", reject);
      request.end(JSON.stringify({ occasion: "Interview", prompt: "wear something revealing", gender: "men" }));
    });

    assert.equal(response.status, 200);
    assert.equal(response.body.adjusted, true);
    assert.match(response.body.explanation, /interview dress code/i);
    assert.notEqual(response.body.picks.find(pick => pick.slot === "top").itemId, "black-buttoned-vest");
    assert.equal(geminiUrl, "https://generativelanguage.googleapis.com/v1beta/models/gemini-4-hydrogen:generateContent");
    assert.equal(geminiOptions.headers["x-goog-api-key"], "test-key");
    assert.equal(geminiRequest.generationConfig.responseMimeType, "application/json");
    assert.deepEqual(geminiRequest.generationConfig.responseSchema.properties.picks.items.properties.itemId, {
      type: "STRING",
      nullable: true
    });
    assert.equal(geminiRequest.systemInstruction.parts[0].text, SYSTEM_PROMPT);
    const userMessage = geminiRequest.contents[0].parts[0].text;
    const serializedItems = userMessage.split("Allowed items by slot: ")[1];
    const sentItems = JSON.parse(serializedItems);
    const fields = ["id", "name", "type", "color", "sleeve", "length", "formality", "warmth"].sort();
    const menIds = new Set(closet.items.filter(item => item.gender === "men").map(item => item.id));
    for (const item of Object.values(sentItems).flat()) {
      assert.deepEqual(Object.keys(item).sort(), fields);
      assert.ok(!("img" in item) && !("alt" in item));
      assert.ok(menIds.has(item.id));
    }
  } finally {
    global.fetch = originalFetch;
    if (originalKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = originalKey;
    if (originalModel === undefined) delete process.env.GEMINI_MODEL;
    else process.env.GEMINI_MODEL = originalModel;
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
});
