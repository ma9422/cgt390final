(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.ClosetStylingRules = api;
})(globalThis, function () {
  let closet = null;

  function setCloset(data) {
    closet = data;
  }

  function allowedItems(occasionName, gender = "female") {
    if (!closet) throw new Error("Closet data has not been loaded.");
    if (!["female", "men"].includes(gender)) throw new Error(`Unknown closet gender: ${gender}`);
    const selected = closet.occasions.find(item => item.name === occasionName);
    if (!selected) throw new Error(`Unknown occasion: ${occasionName}`);
    const dressCode = selected.dressCode || {};

    return Object.fromEntries(closet.slots.map(slot => {
      const slotCode = dressCode[slot.key] || {};
      const minFormality = Math.max(selected.formality[0], dressCode.minFormality || 0);
      const items = closet.items.filter(item => {
        if (item.gender !== gender || item.type !== slot.key || !item.occasions.includes(occasionName)) return false;
        if (item.formality < minFormality || item.formality > selected.formality[1]) return false;
        if (dressCode.coverage && !dressCode.coverage.includes(item.coverage)) return false;
        if (slotCode.sleeve && !slotCode.sleeve.includes(item.sleeve)) return false;
        if (slotCode.length && !slotCode.length.includes(item.length)) return false;
        return true;
      });
      return [slot.key, items];
    }));
  }

  return { setCloset, allowedItems };
});
