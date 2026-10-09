import { readFile, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

// Download only the result of this build, never a previous successful build.
async function main() {
  const [resultFile, outputFile] = process.argv.slice(2);
  if (!resultFile || !outputFile) {
    throw new Error('Usage: node scripts/download-apk.mjs <EAS result JSON> <output.apk>');
  }
  // Windows PowerShell's UTF-8 output can include a byte-order mark.
  const result = JSON.parse((await readFile(resultFile, 'utf8')).replace(/^\uFEFF/, ''));
  const builds = Array.isArray(result) ? result : [result];
  const build = builds.find((item) => item.platform === 'ANDROID');
  if (!build || build.status !== 'FINISHED') {
    throw new Error('EAS did not return a finished Android build. Check the EAS build logs.');
  }
  const artifact = build.artifacts?.buildUrl;
  if (!artifact || new URL(artifact).protocol !== 'https:') {
    throw new Error('The Android build has no HTTPS artifact download URL.');
  }
  const response = await fetch(artifact, { signal: AbortSignal.timeout(180_000) });
  if (!response.ok) {
    throw new Error(`APK download failed with HTTP ${response.status}.`);
  }
  const bytes = Buffer.from(await response.arrayBuffer());
  // APKs are ZIP archives. Reject an HTML error page or an empty download.
  if (bytes.length < 4 || bytes.readUInt32LE(0) !== 0x04034b50) {
    throw new Error('The downloaded artifact is not an APK/ZIP archive.');
  }
  await mkdir(path.dirname(outputFile), { recursive: true });
  await writeFile(outputFile, bytes);
  console.log(`Saved Android build ${build.id} to ${outputFile} (${bytes.length} bytes).`);
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
