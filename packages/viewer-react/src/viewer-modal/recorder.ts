import type { ArchiveRecorder } from "@jittle-lamp/shared";

const desktopSourceLabels = { display: "Display", window: "Window", application: "App" } as const;

/** What made the recording, as rows for the Info tab. */
export function describeRecorder(about: ArchiveRecorder): { title: string; name: string; rows: Array<[string, string]> } {
  switch (about.kind) {
    case "e2e-runner":
      return {
        title: "Runner used",
        name: about.runner.name,
        rows: [
          ["Runner", about.runner.name],
          ["Runner version", about.runner.version],
          ["Engine", about.runner.engine ? `${about.runner.engine.name} ${about.runner.engine.version}` : "Not saved"],
          [
            "Browser",
            about.runner.browser
              ? `${about.runner.browser.name}${about.runner.browser.version ? ` ${about.runner.browser.version}` : ""}${about.runner.browser.headless ? " (headless)" : ""}`
              : "Not saved"
          ],
          ["Test case", about.testRun?.testCaseKey ?? about.testRun?.testCaseId ?? "Not saved"],
          ["Recorder type", "E2E runner"]
        ]
      };
    case "desktop-recorder": {
      const { source } = about.recorder;
      const rows: Array<[string, string]> = [[desktopSourceLabels[source.type], source.name]];
      if (source.bundleId) rows.push(["Bundle ID", source.bundleId]);
      rows.push(["App version", about.recorder.version], ["OS", about.recorder.os], ["Recorder type", "Jittle Lamp for Mac"]);
      return { title: "Recorded with", name: "Jittle Lamp for Mac", rows };
    }
    case "browser-extension":
      return {
        title: "Extension used",
        name: about.extension.name,
        rows: [
          ["Extension", about.extension.name],
          ["Extension version", about.extension.version],
          ["Extension ID", about.extension.extensionId ?? "Not saved"],
          ["Manifest version", about.extension.manifestVersion ? `MV${about.extension.manifestVersion}` : "Not saved"],
          ["Recorder type", "Chrome extension"]
        ]
      };
  }
}
