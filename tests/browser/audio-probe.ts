import type { Page } from "@playwright/test";
export async function energy(page: Page, ms = 1000) {
  return await page.evaluate(async (duration) => {
    const stream = (window as any).__remoteStream as MediaStream | undefined;
    if (!stream) throw new Error("No incoming digital audio stream");
    const ctx = new AudioContext();
    await ctx.resume();
    const source = ctx.createMediaStreamSource(stream);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 2048;
    source.connect(analyser);
    const data = new Float32Array(analyser.fftSize);
    let peak = 0;
    const end = Date.now() + duration;
    while (Date.now() < end) {
      analyser.getFloatTimeDomainData(data);
      let sum = 0;
      for (const v of data) sum += v * v;
      peak = Math.max(peak, Math.sqrt(sum / data.length));
      await new Promise((r) => setTimeout(r, 30));
    }
    source.disconnect();
    await ctx.close();
    return peak;
  }, ms);
}
