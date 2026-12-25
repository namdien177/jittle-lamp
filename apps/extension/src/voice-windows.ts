const voiceSetupPath = "voice-setup.html";

let openingSetup: Promise<void> | null = null;
let openingPanel: Promise<void> | null = null;

/** Opens the voice setup, or brings back the one that is open. */
export function openVoiceSetup(): Promise<void> {
  openingSetup ??= showVoiceSetup().finally(() => {
    openingSetup = null;
  });
  return openingSetup;
}

async function showVoiceSetup(): Promise<void> {
  const url = chrome.runtime.getURL(voiceSetupPath);
  const [existing] = await chrome.runtime.getContexts({ contextTypes: ["TAB"], documentUrls: [url] });
  if (existing) {
    await chrome.windows.update(existing.windowId, { focused: true, drawAttention: true });
    return;
  }
  await chrome.windows.create({ url, type: "popup", width: 460, height: 660, focused: true });
}

/**
 * Opens the live transcript beside the page. Chrome allows it only while it still knows about the
 * click, so this has to run before anything is awaited.
 */
export function openTranscriptPanel(sender: chrome.runtime.MessageSender): void {
  const windowId = sender.tab?.windowId;
  if (windowId === undefined) return;

  try {
    openingPanel = chrome.sidePanel.open({ windowId }).catch(warnAboutPanel);
  } catch (error) {
    warnAboutPanel(error);
  }
}

// Longer than the pauses between two steps of the panel's slide.
const settledAfterMs = 300;
const widthCheckEveryMs = 50;
const settlesWithinMs = 2_000;

/**
 * Waits until the page has the width it keeps beside a panel that was just opened. The page is
 * squeezed while the panel slides in, and a video should not begin with that.
 */
export async function waitForPageBesidePanel(tabId: number): Promise<void> {
  if (!openingPanel) return;
  await openingPanel;
  openingPanel = null;

  const startedAt = Date.now();
  let changedAt = startedAt;
  let width = (await chrome.tabs.get(tabId)).width;
  while (Date.now() - changedAt < settledAfterMs && Date.now() - startedAt < settlesWithinMs) {
    await new Promise((resolve) => setTimeout(resolve, widthCheckEveryMs));
    const current = (await chrome.tabs.get(tabId)).width;
    if (current === width) continue;
    width = current;
    changedAt = Date.now();
  }
}

function warnAboutPanel(error: unknown): void {
  console.warn("[jittle-lamp] The live transcript could not be opened.", error);
}
