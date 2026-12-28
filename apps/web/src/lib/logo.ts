import { checkLogo } from "@protocol/domain";

export function logoReadable(dataUrl: string): Promise<boolean> {
  if (!checkLogo(dataUrl).ok) return Promise.resolve(false);
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(true);
    img.onerror = () => resolve(false);
    img.src = dataUrl;
  });
}
