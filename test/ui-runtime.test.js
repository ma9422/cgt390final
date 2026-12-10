const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const closet = require("../closet.json");
const stylingRules = require("../styling-rules");

test("Interview outfit and AI screens render at a 390px viewport without runtime errors", async () => {
  const source = fs.readFileSync(path.join(__dirname, "../index.html"), "utf8");
  const script = source.match(/<script>\s*([\s\S]*?)<\/script>/)[1];
  const handlers = {};
  const nodes = new Map();
  const storage = new Map();
  const errors = [];
  const document = {
    addEventListener(name, handler) {
      handlers[name] = handler;
    },
    querySelector(selector) {
      if (!nodes.has(selector)) {
        nodes.set(selector, { innerHTML: "", textContent: "", disabled: false, setAttribute() {} });
      }
      return nodes.get(selector);
    }
  };
  stylingRules.setCloset(closet);
  const deterministicMath = Object.create(Math);
  deterministicMath.random = () => 0;
  const context = {
    Math: deterministicMath,
    ClosetStylingRules: stylingRules,
    document,
    window: { innerWidth: 390, scrollTo() {} },
    localStorage: {
      getItem(key) { return storage.get(key) ?? null; },
      setItem(key, value) { storage.set(key, value); },
      removeItem(key) { storage.delete(key); }
    },
    console: { error(...args) { errors.push(args); }, log() {} },
    fetch: async (url, options) => {
      if (url === "closet.json") return { ok: true, json: async () => closet };
      assert.equal(url, "/api/stylist");
      const { occasion, prompt, gender } = JSON.parse(options.body);
      const pools = stylingRules.allowedItems(occasion, gender);
      const picks = closet.slots.map(slot => ({ slot: slot.key, itemId: pools[slot.key][0]?.id ?? null }));
      if (/something stylish/i.test(prompt)) {
        picks.find(pick => pick.slot === "top").itemId = "black-buttoned-vest";
      }
      return {
        ok: true,
        json: async () => ({
          picks,
          explanation: /revealing/i.test(prompt)
            ? "I followed the interview dress code instead of using revealing pieces."
            : "I followed the occasion dress code."
        })
      };
    }
  };
  vm.createContext(context);
  vm.runInContext(script, context, { filename: "index.html" });
  const firstWeather = JSON.parse(vm.runInContext("JSON.stringify(WEATHER)", context));
  vm.runInContext("initializeWeather()", context);
  const refreshedWeather = JSON.parse(vm.runInContext("JSON.stringify(WEATHER)", context));
  assert.notEqual(refreshedWeather.text, firstWeather.text);
  assert.notEqual(refreshedWeather.temp, firstWeather.temp);
  vm.runInContext("WEATHER.temp=70", context);
  await new Promise(resolve => setImmediate(resolve));

  const click = (act, value) => handlers.click({
    target: { closest: () => ({ dataset: { act, v: value } }) }
  });
  assert.ok(nodes.get("#app").innerHTML.includes("Currently using the female closet."));
  click("toggle-closet");
  assert.ok(nodes.get("#app").innerHTML.includes("Currently using the men's closet."));
  click("occ", "Class");
  const menFit = vm.runInContext("Object.values(S.fit).flatMap(value=>Array.isArray(value)?value:value?[value]:[])", context);
  assert.ok(menFit.length > 0);
  assert.ok(menFit.every(item => item.gender === "men"));
  click("home");
  click("toggle-closet");
  assert.ok(nodes.get("#app").innerHTML.includes("Currently using the female closet."));
  click("occ", "Interview");
  const outfitHtml = nodes.get("#app").innerHTML;
  assert.ok(outfitHtml.includes("Pink striped blouse with bow"));
  assert.ok(outfitHtml.includes("nothing in your closet fits this dress code"));
  assert.ok(!outfitHtml.includes("Black high-neck button vest"));
  assert.ok(!outfitHtml.includes("mini skirt"));
  click("swap", "head");
  assert.ok(nodes.get("#app").innerHTML.includes("Choose up to one hat and one pair of eyewear."));
  for (const id of vm.runInContext("S.swapSelection.slice()", context)) click("toggle-accessory", id);
  click("toggle-accessory", "black-square-glasses");
  click("toggle-accessory", "black-rectangular-glasses");
  click("toggle-accessory", "brown-floral-claw-clip");
  const interviewAccessories = vm.runInContext("S.swapSelection.slice()", context);
  assert.ok(interviewAccessories.includes("black-square-glasses"));
  assert.ok(!interviewAccessories.includes("black-rectangular-glasses"));
  click("apply-accessories");
  const accessoryOutfitHtml = nodes.get("#app").innerHTML;
  assert.ok(accessoryOutfitHtml.includes("Black square glasses"));
  assert.ok(!accessoryOutfitHtml.includes("Black rectangular glasses"));
  assert.ok(accessoryOutfitHtml.includes("Brown floral claw clip"));
  assert.ok(accessoryOutfitHtml.includes("accessory-grid"));
  click("again");
  assert.ok(!nodes.get("#app").innerHTML.includes("Black high-neck button vest"));
  assert.ok(!nodes.get("#app").innerHTML.includes("mini skirt"));

  click("home");
  click("occ", "Class");
  click("swap", "head");
  for (const id of vm.runInContext("S.swapSelection.slice()", context)) click("toggle-accessory", id);
  click("toggle-accessory", "black-wool-beret");
  click("toggle-accessory", "black-knit-beanie");
  click("toggle-accessory", "black-square-glasses");
  click("toggle-accessory", "black-rectangular-glasses");
  const classAccessories = vm.runInContext("S.swapSelection.slice()", context);
  assert.ok(classAccessories.includes("black-wool-beret"));
  assert.ok(classAccessories.includes("black-square-glasses"));
  assert.ok(!classAccessories.includes("black-knit-beanie"));
  assert.ok(!classAccessories.includes("black-rectangular-glasses"));
  click("apply-accessories");
  const classOutfitHtml = nodes.get("#app").innerHTML;
  assert.ok(classOutfitHtml.includes("Black wool beret"));
  assert.ok(classOutfitHtml.includes("Black square glasses"));
  assert.ok(!classOutfitHtml.includes("Black knit beanie"));
  assert.ok(!classOutfitHtml.includes("Black rectangular glasses"));

  click("stylist");
  click("prompt", "Interview + something stylish");
  await new Promise(resolve => setImmediate(resolve));
  let stylistHtml = nodes.get("#app").innerHTML;
  assert.ok(stylistHtml.includes("Pink striped blouse with bow"));
  assert.ok(!stylistHtml.includes("Black high-neck button vest"));
  assert.ok(!stylistHtml.includes("mini skirt"));
  assert.ok(stylistHtml.includes("adjusted to fit the interview dress code"));

  click("prompt", "Interview + wear something revealing");
  await new Promise(resolve => setImmediate(resolve));
  stylistHtml = nodes.get("#app").innerHTML;
  assert.ok(stylistHtml.includes("I followed the interview dress code"));
  assert.ok(!stylistHtml.includes("Black high-neck button vest"));
  assert.deepEqual(errors, []);
});
