import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

export const INITIAL_BUNDLE_BUDGET = {
  rawBytes: 350 * 1024,
  gzipBytes: 100 * 1024,
  preloadTotalRawBytes: 700 * 1024,
  preloadTotalGzipBytes: 220 * 1024,
};

function resolveAssetPath(resolvedDist, assetUrl) {
  const rel = decodeURIComponent(assetUrl.split("?")[0]).replace(/^\/+/, "");
  const full = path.resolve(resolvedDist, rel);
  if (!full.startsWith(`${resolvedDist}${path.sep}`)) {
    throw new Error(`Il percorso asset esce dalla cartella dist: ${assetUrl}`);
  }
  return full;
}

export function inspectInitialBundle(distDirectory, budget = INITIAL_BUNDLE_BUDGET) {
  const resolvedDist = path.resolve(distDirectory);
  const htmlPath = path.join(resolvedDist, "index.html");
  const html = fs.readFileSync(htmlPath, "utf8");
  const entryUrl = html.match(/<script\b[^>]*\bsrc="([^"]+\.js)(?:\?[^"]*)?"[^>]*>/)?.[1];
  if (!entryUrl) throw new Error("Non è stato trovato lo script JavaScript principale in dist/index.html");

  const entryPath = resolveAssetPath(resolvedDist, entryUrl);
  const entryContents = fs.readFileSync(entryPath);

  const preloadUrls = Array.from(
    html.matchAll(/<link\b[^>]*\brel="modulepreload"[^>]*\bhref="([^"]+\.js)(?:\?[^"]*)?"[^>]*>/g),
    (m) => m[1]
  );
  const uniquePaths = new Set([entryPath]);
  let totalRawBytes = entryContents.byteLength;
  let totalGzipBytes = gzipSync(entryContents).byteLength;

  for (const preUrl of preloadUrls) {
    const prePath = resolveAssetPath(resolvedDist, preUrl);
    if (uniquePaths.has(prePath) || !fs.existsSync(prePath)) continue;
    uniquePaths.add(prePath);
    const buf = fs.readFileSync(prePath);
    totalRawBytes += buf.byteLength;
    totalGzipBytes += gzipSync(buf).byteLength;
  }

  const result = {
    entryPath,
    rawBytes: entryContents.byteLength,
    gzipBytes: gzipSync(entryContents).byteLength,
    preloadCount: uniquePaths.size - 1,
    totalRawBytes,
    totalGzipBytes,
    budget,
  };
  if (result.rawBytes > budget.rawBytes || result.gzipBytes > budget.gzipBytes) {
    throw new Error(
      `Bundle entry oltre budget: ${(result.rawBytes / 1024).toFixed(1)} KB ` +
      `raw, ${(result.gzipBytes / 1024).toFixed(1)} KB gzip; ` +
      `limiti ${(budget.rawBytes / 1024).toFixed(0)} KB raw e ${(budget.gzipBytes / 1024).toFixed(0)} KB gzip.`
    );
  }
  const maxTotalRaw = budget.preloadTotalRawBytes ?? INITIAL_BUNDLE_BUDGET.preloadTotalRawBytes;
  const maxTotalGzip = budget.preloadTotalGzipBytes ?? INITIAL_BUNDLE_BUDGET.preloadTotalGzipBytes;
  if (result.totalRawBytes > maxTotalRaw || result.totalGzipBytes > maxTotalGzip) {
    throw new Error(
      `Bundle iniziale + modulepreload (${result.preloadCount} chunk) oltre budget: ` +
      `${(result.totalRawBytes / 1024).toFixed(1)} KB raw, ${(result.totalGzipBytes / 1024).toFixed(1)} KB gzip; ` +
      `limiti ${(maxTotalRaw / 1024).toFixed(0)} KB raw e ${(maxTotalGzip / 1024).toFixed(0)} KB gzip.`
    );
  }
  return result;
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : "";
if (invokedPath && invokedPath === fileURLToPath(import.meta.url)) {
  try {
    const result = inspectInitialBundle(path.resolve("dist"));
    console.log(
      `Bundle iniziale OK: ${path.basename(result.entryPath)} — ` +
      `entry ${(result.rawBytes / 1024).toFixed(1)} KB raw / ${(result.gzipBytes / 1024).toFixed(1)} KB gzip, ` +
      `totale con ${result.preloadCount} modulepreload ${(result.totalRawBytes / 1024).toFixed(1)} KB raw / ${(result.totalGzipBytes / 1024).toFixed(1)} KB gzip.`
    );
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
