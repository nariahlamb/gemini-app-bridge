// Only a short, explicit image refusal is safe to route again. Never infer it
// from a downgrade, a generic 429, an empty reply, or lost image bytes.
export function imageQuotaNotice(text = ""): boolean {
  const s = text.trim().replace(/\s+/g, " ");
  return s.length <= 500 && (
    /^(?:一旦|等到?)(?:您|你)的(?:生图|图片生成)?(?:额度|配额)(?:重置|恢复)[，, ]*我就可以(?:为您|为你)?(?:创建|生成|制作)更多(?:图片|图像)/.test(s) ||
    /^(?:您|你)(?:今天|今日)?(?:已|已经)(?:达到|用完)(?:了)?[^。]{0,32}(?:图片|图像)(?:生成)?(?:的)?(?:上限|限额|额度|配额)/.test(s) ||
    /^i (?:can|will be able to) (?:create|generate|make) more images (?:once|when|after) your (?:limit|quota) resets/i.test(s) ||
    /^once your (?:limit|quota) resets,? i can (?:create|generate|make) more images/i.test(s) ||
    /^you(?:'ve|’ve| have) (?:reached|hit|used up) (?:your |the )?(?:daily )?(?:image generation (?:limit|quota)|limit (?:for|on) (?:creating|generating) images)/i.test(s)
  );
}
