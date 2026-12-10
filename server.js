const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { allowedItems, setCloset } = require("./styling-rules");

const ROOT = __dirname;
const PORT = Number(process.env.PORT || 4173);
const MAX_BODY_BYTES = 16 * 1024;
const CLOSET_GENDERS = ["female", "men"];
const MODEL_FIELDS = ["id", "name", "type", "color", "sleeve", "length", "formality", "warmth"];
const SYSTEM_PROMPT = [
  "You are a personal stylist. Recommend one item per slot from the provided allowed items.",
  "The dress code is a hard constraint. Choose only from the provided items. If the user's request conflicts with the dress code, follow the dress code and say so in one sentence.",
  "Return only the requested JSON. Use null only for a slot with no allowed items."
].join(" ");

const closet = JSON.parse(fs.readFileSync(path.join(ROOT, "closet.json"), "utf8"));
setCloset(closet);

function projectAllowedItems(pools) {
  return Object.fromEntries(closet.slots.map(slot => [
    slot.key,
    (pools[slot.key] || []).map(item => Object.fromEntries(MODEL_FIELDS.map(field => [
      field,
      item[field] ?? null
    ])))
  ]));
}

function ruleBasedPicks(pools) {
  return closet.slots.map(slot => ({
    slot: slot.key,
    itemId: pools[slot.key][0]?.id ?? null
  }));
}

function validatePicks(result, pools) {
  if (!result || !Array.isArray(result.picks) || typeof result.explanation !== "string") return false;
  if (result.picks.length !== closet.slots.length) return false;

  const picks = new Map();
  for (const pick of result.picks) {
    if (!pick || typeof pick.slot !== "string" || picks.has(pick.slot)) return false;
    const slot = closet.slots.find(item => item.key === pick.slot);
    if (!slot) return false;

    const allowed = pools[slot.key] || [];
    if (allowed.length === 0) {
      if (pick.itemId !== null) return false;
    } else {
      if (typeof pick.itemId !== "string") return false;
      const exists = closet.items.some(item => item.id === pick.itemId);
      if (!exists || !allowed.some(item => item.id === pick.itemId)) return false;
    }
    picks.set(slot.key, pick.itemId);
  }
  return picks.size === closet.slots.length;
}

function conflictExplanation(occasion, prompt) {
  if (occasion === "Interview" && /\b(revealing|sleeveless|mini|shorts)\b/i.test(prompt)) {
    return "I followed the interview dress code instead of using revealing or unsuitable pieces.";
  }
  return "";
}

function parseJsonBody(request) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let tooLarge = false;
    request.on("data", chunk => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        tooLarge = true;
        chunks.length = 0;
      } else if (!tooLarge) {
        chunks.push(chunk);
      }
    });
    request.on("end", () => {
      if (tooLarge) {
        reject(Object.assign(new Error("Request is too large."), { statusCode: 413 }));
        return;
      }
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch {
        reject(Object.assign(new Error("Request body must be valid JSON."), { statusCode: 400 }));
      }
    });
    request.on("error", reject);
  });
}

function sendJson(response, statusCode, body) {
  response.writeHead(statusCode, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store"
  });
  response.end(JSON.stringify(body));
}

async function handleStylist(request, response) {
  if (request.method !== "POST") {
    sendJson(response, 405, { error: "Method not allowed." });
    return;
  }
  if (!process.env.GEMINI_API_KEY) {
    sendJson(response, 503, { error: "The stylist needs a Gemini API key configured on the server." });
    return;
  }

  let body;
  try {
    body = await parseJsonBody(request);
  } catch (error) {
    sendJson(response, error.statusCode || 400, { error: error.message });
    return;
  }
  if (!body || typeof body.prompt !== "string" || !body.prompt.trim() || body.prompt.length > 160) {
    sendJson(response, 400, { error: "Enter a styling request of 1 to 160 characters." });
    return;
  }
  if (typeof body.occasion !== "string" || !closet.occasions.some(item => item.name === body.occasion)) {
    sendJson(response, 400, { error: "Choose a supported occasion." });
    return;
  }
  const gender = body.gender === undefined ? "female" : body.gender;
  if (typeof gender !== "string" || !CLOSET_GENDERS.includes(gender)) {
    sendJson(response, 400, { error: "Choose a supported closet." });
    return;
  }

  const pools = allowedItems(body.occasion, gender);
  const modelItems = projectAllowedItems(pools);
  const modelInput = [
    `Closet: ${gender}`,
    `Occasion: ${body.occasion}`,
    `Dress code constraints: ${JSON.stringify(closet.occasions.find(item => item.name === body.occasion).dressCode)}`,
    `User request: ${body.prompt.trim()}`,
    `Allowed items by slot: ${JSON.stringify(modelItems)}`
  ].join("\n");
  const schema = {
    type: "OBJECT",
    properties: {
      picks: {
        type: "ARRAY",
        items: {
          type: "OBJECT",
          properties: {
            slot: { type: "STRING", enum: closet.slots.map(slot => slot.key) },
            itemId: { type: "STRING", nullable: true }
          },
          required: ["slot", "itemId"]
        }
      },
      explanation: { type: "STRING" }
    },
    required: ["picks", "explanation"]
  };

  try {
    const model = process.env.GEMINI_MODEL || "gemini-4-hydrogen";
    const modelResponse = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: "POST",
      headers: {
        "x-goog-api-key": process.env.GEMINI_API_KEY,
        "content-type": "application/json"
      },
      body: JSON.stringify({
        systemInstruction: {
          parts: [{ text: SYSTEM_PROMPT }]
        },
        contents: [{ parts: [{ text: modelInput }] }],
        generationConfig: {
          responseMimeType: "application/json",
          responseSchema: schema
        }
      })
    });
    if (!modelResponse.ok) {
      console.error(`Gemini stylist request failed with status ${modelResponse.status}.`);
      sendJson(response, 502, { error: "The AI stylist could not generate a look. Check the server configuration and try again." });
      return;
    }

    const completion = await modelResponse.json();
    const content = completion.candidates?.[0]?.content?.parts
      ?.map(part => part.text || "")
      .join("");
    let result;
    try {
      result = JSON.parse(content);
    } catch {
      result = null;
    }

    const valid = validatePicks(result, pools);
    const picks = valid ? result.picks : ruleBasedPicks(pools);
    const conflict = conflictExplanation(body.occasion, body.prompt);
    const explanation = [
      conflict,
      valid ? result.explanation.trim() : "I adjusted the picks to use only items that fit the dress code."
    ].filter(Boolean).join(" ");
    sendJson(response, 200, {
      picks,
      explanation,
      adjusted: !valid
    });
  } catch (error) {
    console.error("AI stylist request failed:", error.message);
    sendJson(response, 502, { error: "The AI stylist could not be reached. Try again shortly." });
  }
}

function contentType(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  return ({
    ".html": "text/html; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg"
  })[ext] || "application/octet-stream";
}

async function serveStatic(request, response, pathname) {
  if (request.method !== "GET") {
    response.writeHead(405);
    response.end("Method not allowed.");
    return;
  }
  const relativePath = pathname === "/" ? "index.html" : decodeURIComponent(pathname.slice(1));
  const filePath = path.resolve(ROOT, relativePath);
  if (!filePath.startsWith(`${ROOT}${path.sep}`)) {
    response.writeHead(403);
    response.end("Forbidden.");
    return;
  }
  try {
    const contents = await fs.promises.readFile(filePath);
    response.writeHead(200, { "content-type": contentType(filePath) });
    response.end(contents);
  } catch (error) {
    if (error.code === "ENOENT" || error.code === "EISDIR") {
      response.writeHead(404);
      response.end("Not found.");
      return;
    }
    throw error;
  }
}

function createServer() {
  return http.createServer((request, response) => {
    let pathname;
    try {
      pathname = new URL(request.url, "http://localhost").pathname;
    } catch {
      response.writeHead(400);
      response.end("Invalid request URL.");
      return;
    }
    const handler = pathname === "/api/stylist"
      ? handleStylist(request, response)
      : serveStatic(request, response, pathname);
    Promise.resolve(handler).catch(error => {
      console.error("Request failed:", error.message);
      if (!response.headersSent) sendJson(response, 500, { error: "The server could not complete the request." });
      else response.destroy();
    });
  });
}

if (require.main === module) {
  createServer().listen(PORT, "0.0.0.0", () => {
    console.log(`Closet stylist app listening on port ${PORT}.`);
  });
}

module.exports = {
  SYSTEM_PROMPT,
  conflictExplanation,
  createServer,
  projectAllowedItems,
  ruleBasedPicks,
  validatePicks
};
