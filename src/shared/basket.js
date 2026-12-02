import { dedupeKeyForUrl } from "./site-rules.js";

export const BASKET_STORAGE_KEY = "gs_collector_basket_v1";
let writes = Promise.resolve();

export function mutateBasket(storage, action) {
  const operation = writes.then(async () => {
    const stored = await storage.get(BASKET_STORAGE_KEY);
    let basket = stored[BASKET_STORAGE_KEY] || [];
    const acceptedIds = [];
    if (action.type === "add") {
      const keys = new Set(basket.map(item => dedupeKeyForUrl(item.url)));
      for (const item of action.items) {
        const key = dedupeKeyForUrl(item.url);
        if (!keys.has(key)) {
          if (basket.length >= 20) continue;
          keys.add(key);
          basket.push({ ...item, id: crypto.randomUUID() });
        }
        acceptedIds.push(item.id);
      }
    } else if (action.type === "remove") {
      const ids = new Set(action.ids);
      basket = basket.filter(item => !ids.has(item.id));
    } else if (action.type === "move") {
      const index = basket.findIndex(item => item.id === action.id);
      const to = index + Math.sign(action.delta);
      if (index >= 0 && to >= 0 && to < basket.length) {
        const [item] = basket.splice(index, 1);
        basket.splice(to, 0, item);
      }
    } else throw new Error("未知的采图篮操作。");
    await storage.set({ [BASKET_STORAGE_KEY]: basket });
    return { ok: true, acceptedIds };
  });
  writes = operation.catch(() => {});
  return operation;
}
