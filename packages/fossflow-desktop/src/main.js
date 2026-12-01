const path = require('path');
const fs = require('fs');
const fsPromises = require('fs/promises');
const { pathToFileURL } = require('url');
const { app, BrowserWindow, dialog, protocol, net, Menu, ipcMain } = require('electron');

Menu.setApplicationMenu(null);

const APP_BUILD_DIR = path.join(__dirname, '../resources/app-build');
const APP_SCHEME = 'app';

// Native dialogs (main process) have no access to the renderer's i18next -
// the renderer tells us which language it's in via IPC, and we keep a small
// string table here for the couple of dialogs the main process shows.
const DIALOG_STRINGS = {
  'en-US': {
    unsavedTitle: 'Unsaved changes',
    unsavedMessage: 'You have unsaved changes. Close anyway?',
    close: 'Close',
    cancel: 'Cancel'
  },
  'pl-PL': {
    unsavedTitle: 'Niezapisane zmiany',
    unsavedMessage: 'Masz niezapisane zmiany. Czy na pewno chcesz zamknąć?',
    close: 'Zamknij',
    cancel: 'Anuluj'
  },
  'de-DE': {
    unsavedTitle: 'Ungespeicherte Änderungen',
    unsavedMessage: 'Sie haben ungespeicherte Änderungen. Trotzdem schließen?',
    close: 'Schließen',
    cancel: 'Abbrechen'
  },
  'fr-FR': {
    unsavedTitle: 'Modifications non enregistrées',
    unsavedMessage: 'Vous avez des modifications non enregistrées. Fermer quand même ?',
    close: 'Fermer',
    cancel: 'Annuler'
  },
  'es-ES': {
    unsavedTitle: 'Cambios sin guardar',
    unsavedMessage: 'Tienes cambios sin guardar. ¿Cerrar de todos modos?',
    close: 'Cerrar',
    cancel: 'Cancelar'
  },
  'it-IT': {
    unsavedTitle: 'Modifiche non salvate',
    unsavedMessage: 'Ci sono modifiche non salvate. Chiudere comunque?',
    close: 'Chiudi',
    cancel: 'Annulla'
  },
  'pt-BR': {
    unsavedTitle: 'Alterações não salvas',
    unsavedMessage: 'Você tem alterações não salvas. Fechar mesmo assim?',
    close: 'Fechar',
    cancel: 'Cancelar'
  },
  'cs-CZ': {
    unsavedTitle: 'Neuložené změny',
    unsavedMessage: 'Máte neuložené změny. Přesto zavřít?',
    close: 'Zavřít',
    cancel: 'Zrušit'
  },
  'nl-NL': {
    unsavedTitle: 'Niet-opgeslagen wijzigingen',
    unsavedMessage: 'Je hebt niet-opgeslagen wijzigingen. Toch sluiten?',
    close: 'Sluiten',
    cancel: 'Annuleren'
  },
  'uk-UA': {
    unsavedTitle: 'Незбережені зміни',
    unsavedMessage: 'Є незбережені зміни. Все одно закрити?',
    close: 'Закрити',
    cancel: 'Скасувати'
  }
};
let currentLanguage = 'en-US';
// The folder the last export went to, offered again next time
let lastSaveDir = null;

ipcMain.on('language-changed', (event, lang) => {
  if (DIALOG_STRINGS[lang]) {
    currentLanguage = lang;
  }
});

// After the page's own alert() or confirm(), Electron can leave the window
// without keyboard focus: everything looks normal, but typing into a field
// does nothing until the window is switched away from and back. So the
// preload sends alert() and confirm() here, and after every dialog the
// keyboard goes back to the page.
const refocus = (win) => {
  if (win && !win.isDestroyed()) win.webContents.focus();
};

const showPageDialog = (event, message, confirm) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  const strings = DIALOG_STRINGS[currentLanguage] || DIALOG_STRINGS['en-US'];
  dialog
    .showMessageBox(win, {
      type: confirm ? 'question' : 'info',
      buttons: confirm ? ['OK', strings.cancel] : ['OK'],
      defaultId: 0,
      cancelId: confirm ? 1 : 0,
      noLink: true,
      title: 'ArchFlow',
      message: String(message ?? '')
    })
    .then(({ response }) => {
      event.returnValue = confirm ? response === 0 : true;
    })
    .catch(() => {
      event.returnValue = false;
    })
    .finally(() => {
      refocus(win);
    });
};

ipcMain.on('dialog:alert', (event, message) => {
  showPageDialog(event, message, false);
});

ipcMain.on('dialog:confirm', (event, message) => {
  showPageDialog(event, message, true);
});

protocol.registerSchemesAsPrivileged([
  {
    scheme: APP_SCHEME,
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true }
  }
]);

function serveAppBundle() {
  protocol.handle(APP_SCHEME, (request) => {
    const url = new URL(request.url);
    let relativePath = decodeURIComponent(url.pathname);

    let filePath = path.join(APP_BUILD_DIR, relativePath);
    if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      filePath = path.join(APP_BUILD_DIR, 'index.html');
    }

    return net.fetch(pathToFileURL(filePath).toString());
  });
}

// Turn a diagram name into a filesystem-safe filename stem: strips characters
// invalid on Windows/Linux/macOS, collapses whitespace, and caps the length.
function sanitizeFilename(name) {
  const cleaned = (name || 'Untitled Diagram')
    .replace(/[\\/?%*:|"<>\x00-\x1f]/g, '')
    .trim()
    .replace(/\s+/g, ' ')
    .slice(0, 150);
  return cleaned || 'Untitled Diagram';
}

async function fileExists(filePath) {
  try {
    await fsPromises.access(filePath);
    return true;
  } catch {
    return false;
  }
}

function registerStorageHandlers() {
  const storageDir = path.join(app.getPath('documents'), 'ArchFlow');
  fs.mkdirSync(storageDir, { recursive: true });

  const diagramPath = (id) => path.join(storageDir, `${id}.json`);

  // Picks a filename stem for `name`, appending " (2)", " (3)", ... if it
  // collides with a different diagram. `keepId`, if given, is treated as
  // "this is the diagram being saved" - reusing its own current name is not
  // a collision.
  const uniqueDiagramId = async (name, keepId) => {
    const base = sanitizeFilename(name);
    if (base === keepId) return base;

    let candidate = base;
    let n = 2;
    while (candidate !== keepId && (await fileExists(diagramPath(candidate)))) {
      candidate = `${base} (${n})`;
      n += 1;
    }
    return candidate;
  };

  ipcMain.handle('storage:list', async () => {
    const files = await fsPromises.readdir(storageDir);
    const diagrams = [];

    for (const file of files) {
      if (!file.endsWith('.json')) continue;

      try {
        const filePath = path.join(storageDir, file);
        const stats = await fsPromises.stat(filePath);
        const content = await fsPromises.readFile(filePath, 'utf-8');
        const data = JSON.parse(content);

        diagrams.push({
          id: file.replace(/\.json$/, ''),
          name: data.name || data.title || 'Untitled Diagram',
          lastModified: stats.mtime,
          size: stats.size
        });
      } catch (error) {
        console.error(`Error reading diagram file ${file}:`, error.message);
      }
    }

    return diagrams;
  });

  ipcMain.handle('storage:load', async (event, id) => {
    const content = await fsPromises.readFile(diagramPath(id), 'utf-8');
    return JSON.parse(content);
  });

  ipcMain.handle('storage:save', async (event, id, data) => {
    const newId = await uniqueDiagramId(data.name || data.title, id);
    const payload = { ...data, id: newId, lastModified: new Date().toISOString() };
    await fsPromises.writeFile(diagramPath(newId), JSON.stringify(payload, null, 2));

    if (newId !== id) {
      await fsPromises.unlink(diagramPath(id)).catch(() => {});
    }

    return { success: true, id: newId };
  });

  ipcMain.handle('storage:delete', async (event, id) => {
    await fsPromises.unlink(diagramPath(id));
    return { success: true };
  });

  ipcMain.handle('storage:create', async (event, data) => {
    const id = await uniqueDiagramId(data.name || data.title);
    const payload = {
      ...data,
      id,
      created: new Date().toISOString(),
      lastModified: new Date().toISOString()
    };
    await fsPromises.writeFile(diagramPath(id), JSON.stringify(payload, null, 2));
    return id;
  });
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1280,
    height: 800,
    title: 'ArchFlow',
    icon: path.join(__dirname, '../build/icon.png'),
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      preload: path.join(__dirname, 'preload.js')
    }
  });

  win.webContents.on('will-prevent-unload', (event) => {
    const strings = DIALOG_STRINGS[currentLanguage] || DIALOG_STRINGS['en-US'];
    const choice = dialog.showMessageBoxSync(win, {
      type: 'question',
      buttons: [strings.close, strings.cancel],
      defaultId: 1,
      cancelId: 1,
      title: strings.unsavedTitle,
      message: strings.unsavedMessage
    });

    if (choice === 0) {
      event.preventDefault();
    } else {
      refocus(win);
    }
  });

  // Exports (PNG, JSON) arrive as downloads. Electron asks where to save
  // them with its own dialog, starting in the folder used last time (or
  // Documents), and the page is told how it went so it can say so.
  win.webContents.session.on('will-download', (event, item) => {
    item.setSaveDialogOptions({
      defaultPath: path.join(lastSaveDir || app.getPath('documents'), item.getFilename())
    });
    item.once('done', (doneEvent, state) => {
      const savePath = item.getSavePath();
      if (state === 'completed' && savePath) lastSaveDir = path.dirname(savePath);
      if (!win.isDestroyed()) {
        win.webContents.send('download:done', {
          state,
          name: savePath ? path.basename(savePath) : item.getFilename()
        });
      }
      refocus(win);
    });
  });

  win.loadURL(`${APP_SCHEME}://bundle/`);

  return win;
}

app.whenReady().then(() => {
  serveAppBundle();
  registerStorageHandlers();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
