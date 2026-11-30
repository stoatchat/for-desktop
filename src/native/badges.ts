import { NativeImage, app, ipcMain, nativeImage } from "electron";
import path from "node:path";

import { mainWindow } from "./window";

// internal state
const nativeIcons: Record<number, NativeImage> = {};

export async function setBadgeCount(count: number) {
  switch (process.platform) {
    case "win32": {
      if (count === 0) {
        mainWindow.setOverlayIcon(null, "No Notifications");
        break;
      }

      const iconIndex = Math.min(count, 10);

      if (!nativeIcons[iconIndex]) {
        // Shipped into the asar under .vite/build/badges by the stoat:copy-badges plugin
        const iconPath = path.join(
          app.getAppPath(),
          ".vite/build/badges",
          `${iconIndex}.ico`,
        );
        const icon = nativeImage.createFromPath(iconPath);
        if (icon.isEmpty()) {
          console.error(`[badges] could not load overlay icon: ${iconPath}`);
          return;
        }
        nativeIcons[iconIndex] = icon;
      }

      mainWindow.setOverlayIcon(
        nativeIcons[iconIndex],
        count === -1 ? `Unread Messages` : `${count} Notifications`,
      );
      break;
    }
    default:
      if (count === -1) {
        app.setBadgeCount();
      } else {
        app.setBadgeCount(count);
      }
      break;
  }
}

export function initBadges() {
  ipcMain.on("setBadgeCount", (_event, count: number) => setBadgeCount(count));
}
