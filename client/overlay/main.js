// overlay/main.js

const { app, BrowserWindow, screen, globalShortcut, ipcMain } = require('electron');
const path = require('path');

let mainWindow;
let mouseEventsIgnored = true;

function createWindow() {
  const primaryDisplay = screen.getPrimaryDisplay();
  const { width, height } = primaryDisplay.workAreaSize;

  mainWindow = new BrowserWindow({
    width: width,
    height: height,
    x: 0,
    y: 0,
    transparent: true,
    frame: false,
    alwaysOnTop: true,
    focusable: false,
    skipTaskbar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      nodeIntegration: false,
      contextIsolation: true,
      webSecurity: false,
    },
  });

  // Set click-through initially
  mainWindow.setIgnoreMouseEvents(mouseEventsIgnored, { forward: true });

  // Load the overlay HTML
  mainWindow.loadFile(path.join(__dirname, 'overlay.html'), { chroot: path.join(__dirname, '..') });

  // Optional: Open DevTools for debugging (comment out for production)
  mainWindow.webContents.openDevTools();

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function toggleMouseEvents() {
  mouseEventsIgnored = !mouseEventsIgnored;
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.setIgnoreMouseEvents(mouseEventsIgnored, { forward: true });
    mainWindow.webContents.send('mouse-events-toggled', mouseEventsIgnored);
    console.log(`Mouse events: ${mouseEventsIgnored ? 'IGNORED (click-through)' : 'INTERACTIVE'}`);
  }
}

app.whenReady().then(() => {
  createWindow();

  // Register F10 global shortcut
  globalShortcut.register('F10', () => {
    toggleMouseEvents();
  });

  // IPC handler for renderer requests
  ipcMain.on('toggle-mouse-events', () => {
    toggleMouseEvents();
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  globalShortcut.unregisterAll();
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
});
