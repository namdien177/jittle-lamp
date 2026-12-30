import { getWorkspaceVersion } from "../../../scripts/release/workspace-version";

const configuredWebOrigin = (process.env.JITTLE_LAMP_WEB_ORIGIN?.trim() || "https://jittlelamp.dev").replace(/\/+$/, "");
const webHostPermissions = [
  configuredWebOrigin,
  "http://127.0.0.1:3000",
  "http://localhost:3000"
]
  .filter(Boolean)
  .map((origin) => `${origin}/*`);

export const extensionManifest = {
  manifest_version: 3,
  name: "jittle-lamp",
  version: getWorkspaceVersion(),
  description: "Local-first active-tab recorder for Chromium browser sessions.",
  minimum_chrome_version: "123",
  action: {
    default_title: "jittle-lamp",
    default_icon: {
      "16": "icon.png",
      "32": "icon.png",
      "48": "icon.png",
      "128": "icon.png"
    }
  },
  icons: {
    "16": "icon.png",
    "32": "icon.png",
    "48": "icon.png",
    "128": "icon.png"
  },
  background: {
    service_worker: "background.js",
    type: "module"
  },
  content_security_policy: {
    extension_pages: "script-src 'self' 'wasm-unsafe-eval'; object-src 'self';"
  },
  side_panel: {
    default_path: "voice-panel.html"
  },
  commands: {
    _execute_action: {
      suggested_key: {
        default: "Alt+L"
      },
      description: "Toggle the Jittle Lamp recorder"
    }
  },
  permissions: [
    "activeTab",
    "scripting",
    "storage",
    "alarms",
    "downloads",
    "tabCapture",
    "debugger",
    "offscreen",
    "sidePanel"
  ],
  optional_permissions: [
    "webRequest"
  ],
  host_permissions: [
    "http://127.0.0.1/*",
    "http://127.0.0.1:3001/*",
    "https://jl-api.monthlyparty.com/*",
    ...webHostPermissions
  ],
  optional_host_permissions: [
    "http://*/*",
    "https://*/*"
  ]
} satisfies chrome.runtime.ManifestV3;
