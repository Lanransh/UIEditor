import { randomUUID } from 'node:crypto';

export const textureDirectory = (name: string) => 'UI/UIEditor/' + name;

export function textureMeta(png: Buffer) {
  if (png.length < 24 || !png.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) throw new Error('无法读取导出 PNG。');
  return {
    m_MetaHeader: { m_Version: 1, m_GUID: randomUUID().replaceAll('-', ''), m_AssetType: 101 },
    m_AssetImport: {
      setting: { m_FilterMode: 1, m_Aniso: 1, m_MipBias: 0, m_EnableMipMap: false, m_NPOTScale: 1,
        m_sRGBTexture: false, m_IsReadable: false, m_WrapU: 1, m_WrapV: 1, m_WrapW: 1,
        m_OrginWidth: png.readUInt32BE(16), m_OrginHeight: png.readUInt32BE(20), m_MaxSize: 2048 },
      importDesc: { sourceFormat: 4, imageType: 13, winFormat: 25, androidFormat: 48, iosFormat: 48,
        androidETC2FallbackFormat: 4, usageMode: 0, resizeAlgorithm: 1, compressionQuality: 100,
        androidETC2FallbackDownscale: false, isHDR: false, shapeType: 1, imageBorderType: 0,
        cubemapConvolution: 0, fillTransparentRGB: false },
    },
  };
}
