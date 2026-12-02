import { planLongImageSlices } from "./protocol.js";

export function sliceBudgets(items, outputLimit, split) {
  let extra = Math.max(0, outputLimit - items.length);
  return items.map(item => {
    if (!split || !extra) return 1;
    const cap = Math.min(1 + extra, 6);
    const slices = planLongImageSlices(item.width, item.height, { maxSlices: cap });
    const count = slices?.length || (item.width && item.height ? 1 : cap);
    extra -= count - 1;
    return count;
  });
}

export function partitionReceipt(files, ack) {
  const indices = ack?.acceptedIndices;
  if (!Array.isArray(indices) || ack.importedCount !== indices.length ||
      indices.some(i => !Number.isInteger(i) || i < 0 || i >= files.length) ||
      new Set(indices).size !== indices.length) throw new Error("工作台回执不完整，素材已保留。");
  const accepted = new Set(indices);
  return {
    acceptedIds: [...new Set(indices.map(i => files[i].sourceId))],
    remaining: files.filter((_, i) => !accepted.has(i)),
  };
}
