import type { NativeImage } from 'electron';

// Bound the pixels sent to vision models independently of the image codec.
export function previewSize({width,height}:{width:number,height:number}) {
  const zoom=Math.min(1,768/width,432/height);
  return {width:Math.max(1,Math.round(width*zoom)),height:Math.max(1,Math.round(height*zoom)),zoom};
}

// Flat UI often compresses better losslessly. Compare bytes before allocating Base64.
export function encodeScreenshot(image: Pick<NativeImage, 'toPNG' | 'toJPEG'>, format: unknown = 'auto') {
  if (format !== 'auto' && format !== 'jpeg' && format !== 'jpg' && format !== 'png')
    throw Error('截图格式必须是 auto、jpeg、jpg 或 png。');
  const png = format === 'auto' || format === 'png' ? image.toPNG() : undefined;
  const jpeg = format === 'png' ? undefined : image.toJPEG(80);
  if (png && (!jpeg || png.length <= jpeg.length))
    return { mimeType: 'image/png', data: png.toString('base64'), bytes: png.length };
  return { mimeType: 'image/jpeg', data: jpeg!.toString('base64'), bytes: jpeg!.length };
}
