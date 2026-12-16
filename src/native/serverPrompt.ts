import { BrowserWindow } from "electron";

import { config } from "./config";
import { verifyServer } from "./serverCheck";
import { DEFAULT_BUILD_URL, mainWindow, switchServer } from "./window";

let promptWindow: BrowserWindow | undefined;

const escapeHtml = (value: string) =>
  value.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function buildHtml(current: string) {
  return `<!doctype html>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<title>Choose server</title>
<style>
  body { font: 14px sans-serif; background: #191919; color: #eee; margin: 0; padding: 16px; }
  input { width: 100%; box-sizing: border-box; padding: 8px; margin: 8px 0; background: #2a2a2a; color: #eee; border: 1px solid #444; border-radius: 4px; }
  .row { display: flex; gap: 8px; justify-content: flex-end; margin-top: 8px; }
  button { padding: 6px 14px; background: #3a3a3a; color: #eee; border: 0; border-radius: 4px; cursor: pointer; }
  button.primary { background: #fd6671; color: #fff; }
  small { color: #999; }
  #err { color: #fd6671; min-height: 1.2em; }
</style>
<form id="f">
  <label for="u">Server URL</label>
  <input id="u" autofocus spellcheck="false" placeholder="${DEFAULT_BUILD_URL}" value="${escapeHtml(current)}">
  <small>Address of a self-hosted Stoat web client. Leave empty for the default. The address is checked before switching.</small>
  <div id="err"></div>
  <div class="row">
    <button type="button" id="reset">Reset to default</button>
    <button type="button" id="cancel">Cancel</button>
    <button type="submit" class="primary">Check &amp; switch</button>
  </div>
</form>
<script>
  const go = (action, url) => {
    location.href = "stoat-server://" + action + "?url=" + encodeURIComponent(url || "");
  };
  f.onsubmit = (e) => { e.preventDefault(); go("set", u.value); };
  reset.onclick = () => go("set", "");
  cancel.onclick = () => go("cancel");
</script>`;
}

/**
 * Open a small window asking the user which server to use
 */
export function openServerPrompt() {
  if (promptWindow && !promptWindow.isDestroyed()) {
    promptWindow.focus();
    return;
  }

  const saved = config.getCustomServerUrl();
  const win = (promptWindow = new BrowserWindow({
    width: 460,
    height: 250,
    resizable: false,
    minimizable: false,
    maximizable: false,
    parent: mainWindow,
    modal: false,
    autoHideMenuBar: true,
    backgroundColor: "#191919",
    title: "Choose server",
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  }));
  win.setMenu(null);

  // the page talks to us by navigating to stoat-server://<action>?url=...
  win.webContents.on("will-navigate", (event, navigationUrl) => {
    if (!navigationUrl.startsWith("stoat-server://")) return;
    event.preventDefault();

    const target = new URL(navigationUrl);
    const action = target.hostname;
    const value = target.searchParams.get("url") ?? "";

    if (action === "cancel") {
      win.close();
      return;
    }

    if (action === "set") {
      if (value.trim() === "") {
        win.close();
        if (saved !== "") switchServer();
        return;
      }

      const showError = (message: string) =>
        win.isDestroyed() ||
        win.webContents.executeJavaScript(
          `document.getElementById("err").textContent = ${JSON.stringify(message)}`,
        );

      showError("Checking server…");
      verifyServer(value).then((result) => {
        if (!result.ok) {
          showError(result.error);
          return;
        }

        if (!win.isDestroyed()) win.close();
        switchServer(new URL(result.clientUrl));
      });
    }
  });

  win.on("closed", () => (promptWindow = undefined));
  win.loadURL(
    `data:text/html;charset=utf-8,${encodeURIComponent(buildHtml(saved))}`,
  );
}
