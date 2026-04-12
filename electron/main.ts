import { app, BrowserWindow, dialog, ipcMain, session } from "electron";
import path from "node:path";
import { promises as fs } from "node:fs";

const isDev = Boolean(process.env.ELECTRON_RENDERER_URL);

app.commandLine.appendSwitch("enable-features", "WebMidi,WebMidiInsecureOrigin");

const createWindow = async (): Promise<void> => {
  const mainWindow = new BrowserWindow({
    width: 1600,
    height: 980,
    minWidth: 1200,
    minHeight: 760,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  if (isDev && process.env.ELECTRON_RENDERER_URL) {
    await mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL);
    mainWindow.webContents.openDevTools({ mode: "detach" });
  } else {
    await mainWindow.loadFile(path.join(__dirname, "..", "dist", "index.html"));
  }
};

app.whenReady().then(async () => {
  session.defaultSession.setPermissionRequestHandler(
    (_webContents, permission, callback) => {
      if (permission === "midi" || permission === "midiSysex") {
        callback(true);
        return;
      }

      callback(false);
    }
  );

  session.defaultSession.setPermissionCheckHandler(
    (_webContents, permission) => permission === "midi" || permission === "midiSysex"
  );

  ipcMain.handle("project:save", async (_event, jsonPayload: string) => {
    const result = await dialog.showSaveDialog({
      title: "Save Sequencer Project",
      filters: [{ name: "Sequencer Project", extensions: ["json"] }],
      defaultPath: "sequencer-project.json"
    });

    if (result.canceled || !result.filePath) {
      return { ok: false, cancelled: true };
    }

    await fs.writeFile(result.filePath, jsonPayload, "utf8");
    return { ok: true, path: result.filePath };
  });

  ipcMain.handle("project:load", async () => {
    const result = await dialog.showOpenDialog({
      title: "Load Sequencer Project",
      filters: [{ name: "Sequencer Project", extensions: ["json"] }],
      properties: ["openFile"]
    });

    if (result.canceled || result.filePaths.length === 0) {
      return { ok: false, cancelled: true };
    }

    const filePath = result.filePaths[0];
    const data = await fs.readFile(filePath, "utf8");
    return { ok: true, path: filePath, data };
  });

  await createWindow();

  app.on("activate", async () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      await createWindow();
    }
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});

