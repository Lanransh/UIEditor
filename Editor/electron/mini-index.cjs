// Source: StudioGameToolkit/platform-sdk/mini-index.cjs
// The caller owns ID allocation and the disk transaction.
function indexEntry(previous, nodeId, name) {
  const id = String(nodeId);
  if (!/^\d+$/.test(id) || !name || /[\r\n;]/.test(name)) throw new Error("Mini 节点登记无效");
  const matches = [];
  for (const line of previous.replace(/^\uFEFF/, "").split(/\r?\n/)) {
    if (!line) continue;
    const [key, label] = line.split(";");
    if (label?.toLowerCase() === name.toLowerCase()) matches.push(line);
    else if (key === id) throw new Error("Mini NodeId 已被其他节点占用：" + line);
  }
  if (matches.length > 1) throw new Error("Mini 同名节点登记重复：" + name);
  return { entry: id + ";" + name, matches };
}
module.exports = { indexEntry };
