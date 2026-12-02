import assert from "node:assert/strict";
import test from "node:test";
import { mutateBasket, BASKET_STORAGE_KEY } from "../src/shared/basket.js";
import { sliceBudgets, partitionReceipt } from "../src/shared/transfer-plan.js";
import { dedupeKeyForUrl, detectLoginGate } from "../src/shared/site-rules.js";

test("three tall sources share four output slots in the selected order", () => {
  const items = Array.from({ length: 3 }, () => ({ width: 400, height: 2400 }));
  assert.deepEqual(sliceBudgets(items, 4, true), [2, 1, 1]);
  assert.deepEqual(sliceBudgets(items, 4, false), [1, 1, 1]);
  const files = ["a", "a", "b", "c"].map(sourceId => ({ sourceId }));
  const result = partitionReceipt(files, { acceptedIndices: [1, 3], importedCount: 2 });
  assert.deepEqual(result.acceptedIds, ["a", "c"]);
  assert.deepEqual(result.remaining, [files[0], files[2]]);
  assert.throws(() => partitionReceipt(files, { importedCount: 2 }));
  assert.throws(() => partitionReceipt(files, { importedCount: 2, acceptedIndices: [1, 1] }));
});

test("concurrent panel edits operate on the latest basket and recover after a failed write", async () => {
  let list = ["a", "b", "c"].map(id => ({ id, url: "https://shop.test/" + id }));
  let writable = true;
  const storage = {
    get: async () => ({ [BASKET_STORAGE_KEY]: structuredClone(list) }),
    set: async patch => { if (!writable) throw Error("quota"); list = patch[BASKET_STORAGE_KEY]; },
  };
  await Promise.all(["a", "c"].map(id => mutateBasket(storage, { type: "remove", ids: [id] })));
  assert.deepEqual(list.map(i => i.id), ["b"]);
  const action = { type: "add", items: [{ id: "x", url: "https://shop.test/B" }] };
  writable = false;
  await assert.rejects(mutateBasket(storage, action));
  assert.equal(list.length, 1);
  writable = true;
  assert.deepEqual((await mutateBasket(storage, action)).acceptedIds, ["x"]);
  assert.equal(list.length, 2);
});

test("image identity preserves path and query case, and expired notes report no usable content", () => {
  assert.equal(dedupeKeyForUrl("https://SHOP.test/A?Size=X#section"), "https://shop.test/A?Size=X");
  assert.notEqual(dedupeKeyForUrl("https://shop.test/A"), dedupeKeyForUrl("https://shop.test/a"));
  assert.notEqual(dedupeKeyForUrl("https://shop.test/A?v=B"), dedupeKeyForUrl("https://shop.test/A?v=b"));
  assert.equal(detectLoginGate({ url: "https://www.xiaohongshu.com/explore/example", title: "你访问的页面不见了" }).unavailable, true);
});
