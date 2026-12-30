import { extensionManifest } from "./manifest";

// The browser tests build copies of their own.
const requestedOutdir = process.env.EXTENSION_OUT_DIR?.trim();
const outdir = requestedOutdir ? Bun.pathToFileURL(`${requestedOutdir.replace(/\/+$/, "")}/`) : new URL("../dist/", import.meta.url);
const apiOrigin = (process.env.JITTLE_LAMP_API_ORIGIN?.trim() || "https://jl-api.monthlyparty.com").replace(/\/+$/, "");
const webOrigin = (process.env.JITTLE_LAMP_WEB_ORIGIN?.trim() || "https://jittlelamp.dev").replace(/\/+$/, "");

const result = await Bun.build({
  entrypoints: [
    new URL("../src/background.ts", import.meta.url).pathname,
    new URL("../src/content.ts", import.meta.url).pathname,
    new URL("../src/network-probe.ts", import.meta.url).pathname,
    new URL("../src/offscreen.ts", import.meta.url).pathname,
    new URL("../src/popup.ts", import.meta.url).pathname,
    new URL("../src/voice-setup.ts", import.meta.url).pathname,
    new URL("../src/voice-panel.ts", import.meta.url).pathname,
    new URL("../src/tinyasr-worker.ts", import.meta.url).pathname,
    new URL("../src/pcm-capture-worklet.ts", import.meta.url).pathname
  ],
  outdir: outdir.pathname,
  target: "browser",
  format: "esm",
  sourcemap: "linked",
  naming: "[name].js",
  define: {
    __JITTLE_LAMP_API_ORIGIN__: JSON.stringify(apiOrigin),
    __JITTLE_LAMP_WEB_ORIGIN__: JSON.stringify(webOrigin)
  }
});

if (!result.success) {
  for (const log of result.logs) {
    console.error(log);
  }

  process.exit(1);
}

await Bun.write(
  new URL("manifest.json", outdir),
  `${JSON.stringify(extensionManifest, null, 2)}\n`
);

const pageFiles = [
  "popup.html",
  "popup.css",
  "offscreen.html",
  "voice-page.css",
  "voice-setup.html",
  "voice-setup.css",
  "voice-panel.html",
  "voice-panel.css"
];

await Promise.all([
  ...pageFiles.map((name) => Bun.write(new URL(name, outdir), Bun.file(new URL(`../src/${name}`, import.meta.url)))),
  Bun.write(
    new URL("icon.png", outdir),
    Bun.file(new URL("../../../assets/jittle-lamp-extension-icon.png", import.meta.url))
  ),
  Bun.write(
    new URL("tinyasr-relaxed.wasm", outdir),
    Bun.file(new URL("../../../assets/tinyasr/tinyasr-relaxed.wasm", import.meta.url))
  )
]);

console.info(`Built extension assets into ${outdir.pathname}`);
