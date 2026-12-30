// Source: StudioGameToolkit/platform-sdk/roblox-protocol.cjs
function robloxCapabilities(discovery) {
  const profile = discovery.export;
  if (profile === undefined) {
    return {
      ui: { nodes: discovery.uiEditorImport, images: discovery.uiEditorImageUpload },
      blocks: { nodes: discovery.blockModelImport, materials: discovery.blockModelMaterials },
    };
  }
  if (profile?.platform !== "roblox" || profile.version !== 1 || profile.receipt !== "studio") {
    throw new Error("不支持的 Roblox 导出协议，请更新 Toolkit 和编辑器");
  }
  return profile;
}
module.exports = { robloxCapabilities };
