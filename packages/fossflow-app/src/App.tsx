import { useState, useEffect, useRef, useCallback, useMemo, type ComponentProps } from 'react';
import { Isoflow, UiIcon } from 'fossflow';
import type { HostMenuItem } from 'fossflow';
import {
  getArchflowIcons,
  localizeIcons,
  withCurrentBuiltInIcons,
  getIconCategoryLabels
} from './icons';
import { useTranslation } from 'react-i18next';
import {
  DiagramData,
  mergeDiagramData,
  extractSavableData
} from './diagramUtils';
import { StorageManager } from './StorageManager';
import { DiagramManager } from './components/DiagramManager';
import { storageManager } from './services/storageService';
import { supportedLanguages } from './i18n';
import { AuthGate, useAuth } from './auth/AuthContext';
import { AccountDialog } from './auth/AccountDialog';
import { AdminDialog } from './auth/AdminDialog';
import { allLocales } from 'fossflow';
import { useIconPackManager, IconPackName } from './services/iconPackManager';
import './App.css';
import { BrowserRouter, Route, Routes, useParams } from 'react-router-dom';

// Load core isoflow icons (always loaded)
// Built-in diagram icons: the ArchFlow set (names are localised at render)
const coreIcons = getArchflowIcons('en');

// Stable reference - an inline array literal here would be recreated every
// render, needlessly retriggering the effect in Isoflow that watches this prop.
const MAIN_MENU_OPTIONS: NonNullable<ComponentProps<typeof Isoflow>['mainMenuOptions']> = [
  'ACTION.OPEN',
  'EXPORT.JSON',
  'EXPORT.PNG',
  'ACTION.CLEAR_CANVAS',
  'VERSION'
];

interface SavedDiagram {
  id: string;
  name: string;
  data: any;
  createdAt: string;
  updatedAt: string;
}

function App() {
  // Get base path from PUBLIC_URL, ensure no trailing slash for React Router
  const publicUrl = process.env.PUBLIC_URL || '';
  // React Router basename should not have trailing slash
  const basename = publicUrl ? (publicUrl.endsWith('/') ? publicUrl.slice(0, -1) : publicUrl) : '/';

  return (
    <BrowserRouter basename={basename}>
      {/* With logins (Docker, AUTH_MODE=local): setup, login, guests */}
      <AuthGate>
        <Routes>
          <Route path="/" element={<EditorPage />} />
          <Route path="/display/:readonlyDiagramId" element={<EditorPage />} />
          {/* Share links (ArchFlow with logins): read-only, no login needed */}
          <Route path="/view/:shareToken" element={<EditorPage />} />
        </Routes>
      </AuthGate>
    </BrowserRouter>
  );
}

function EditorPage() {
  // Initialize icon pack manager with core icons
  const iconPackManager = useIconPackManager(coreIcons);
  const { readonlyDiagramId, shareToken } = useParams<{ readonlyDiagramId: string; shareToken: string }>();

  const [diagrams, setDiagrams] = useState<SavedDiagram[]>([]);
  const [currentDiagram, setCurrentDiagram] = useState<SavedDiagram | null>(
    null
  );
  const [diagramName, setDiagramName] = useState('');
  const [showSaveDialog, setShowSaveDialog] = useState(false);
  const [showLoadDialog, setShowLoadDialog] = useState(false);
  const [showExportDialog, setShowExportDialog] = useState(false);
  const [showLanguageDialog, setShowLanguageDialog] = useState(false);
  const [showAccount, setShowAccount] = useState(false);
  const [showAdmin, setShowAdmin] = useState(false);
  const auth = useAuth();
  const [fossflowKey, setFossflowKey] = useState(0); // Key to force re-render of FossFLOW
  // Bumped whenever a different diagram is put into the editor. Model updates
  // still coming from the previous editor instance carry an older generation
  // and are ignored - otherwise they overwrite the freshly loaded diagram
  // (it then showed up empty, and saving stored that empty state).
  const editorGenerationRef = useRef(0);
  const beginEditorReload = () => {
    editorGenerationRef.current += 1;
  };
  const [currentModel, setCurrentModel] = useState<DiagramData | null>(null); // Store current model state
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const [lastAutoSave, setLastAutoSave] = useState<Date | null>(null);
  const [showStorageManager, setShowStorageManager] = useState(false);
  const [showDiagramManager, setShowDiagramManager] = useState(false);
  const [serverStorageAvailable, setServerStorageAvailable] = useState(false);
  const [storageKind, setStorageKind] = useState<'server' | 'electron' | 'session'>('session');
  // The Isoflow canvas calls onModelUpdated continuously with a fresh object reference
  // even when nothing changed (its model selector isn't memoized), so we can't trust every
  // call to mean "the user edited something" - we compare serialized content instead.
  // After any point we know the diagram is in sync (load/save), the *next* onModelUpdated
  // call is treated as the new baseline rather than compared, since it may legitimately
  // differ from whatever the ref held before (e.g. a freshly loaded diagram).
  const lastModelSnapshotRef = useRef<string | null>(null);
  const expectingSyncRef = useRef(false);
  const markDiagramSynced = () => {
    expectingSyncRef.current = true;
  };
  const isReadonlyUrl =
    (window.location.pathname.startsWith('/display/') && readonlyDiagramId) || !!shareToken;
  // A diagram opened with view-only access (shared to view, ArchFlow with logins)
  const [diagramCanEdit, setDiagramCanEdit] = useState(true);

  // Initialize with empty diagram data
  // Create default colors for connectors
  const defaultColors = [
    { id: 'blue', value: '#0066cc' },
    { id: 'green', value: '#00aa00' },
    { id: 'red', value: '#cc0000' },
    { id: 'orange', value: '#ff9900' },
    { id: 'purple', value: '#9900cc' },
    { id: 'black', value: '#000000' },
    { id: 'gray', value: '#666666' }
  ];

  const [diagramData, setDiagramData] = useState<DiagramData>(() => {
    // Initialize with last opened data if available
    const lastOpenedData = localStorage.getItem('archflow-last-opened-data');
    if (lastOpenedData) {
      try {
        const data = JSON.parse(lastOpenedData);
        const importedIcons = (data.icons || []).filter((icon: any) => {
          return icon.collection === 'imported';
        });
        const mergedIcons = [...coreIcons, ...importedIcons];
        return {
          ...data,
          icons: mergedIcons,
          colors: data.colors?.length ? data.colors : defaultColors,
          fitToScreen: data.fitToScreen !== false
        };
      } catch (e) {
        console.error('Failed to load last opened data:', e);
      }
    }

    // Default state if no saved data
    return {
      title: 'Untitled Diagram',
      icons: coreIcons,
      colors: defaultColors,
      items: [],
      views: [],
      fitToScreen: true
    };
  });

  // Check for server storage availability
  useEffect(() => {
    storageManager
      .initialize()
      .then(() => {
        setServerStorageAvailable(storageManager.isServerStorage());
        setStorageKind(storageManager.getStorageKind());
      })
      .catch(console.error);
  }, []);

  // A share link: load the diagram it points to, read-only
  useEffect(() => {
    if (!shareToken) return;
    const loadShared = async () => {
      try {
        const res = await fetch(`/api/shared/${encodeURIComponent(shareToken)}`);
        if (!res.ok) throw new Error(String(res.status));
        const { _permissions, ...data } = await res.json();
        await loadDiagram(
          {
            id: 'shared',
            name: data.name || data.title || t('status.untitled'),
            data,
            createdAt: data.created || new Date().toISOString(),
            updatedAt: data.lastModified || new Date().toISOString()
          },
          true
        );
      } catch {
        alert(t('share.linkFailed'));
      }
    };
    void loadShared();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shareToken]);

  // Check if readonlyDiagramId exists - if exists, load diagram in view-only mode
  useEffect(() => {
    if (!isReadonlyUrl || !readonlyDiagramId || !serverStorageAvailable) return;
    const loadReadonlyDiagram = async () => {
      try {
        const storage = storageManager.getStorage();
        // Get diagram metadata
        const diagramList = await storage.listDiagrams();
        const diagramInfo = diagramList.find((d) => {
          return d.id === readonlyDiagramId;
        });
        // Load the diagram data from server storage
        const { _permissions, ...data } = (await storage.loadDiagram(readonlyDiagramId)) as any;
        // Convert to SavedDiagram interface format
        const readonlyDiagram: SavedDiagram = {
          id: readonlyDiagramId,
          name: diagramInfo?.name || data.title || 'Readonly Diagram',
          data: data,
          createdAt: new Date().toISOString(),
          updatedAt:
            diagramInfo?.lastModified.toISOString() || new Date().toISOString()
        };
        await loadDiagram(readonlyDiagram, true);
      } catch (error) {
        // Alert if unable to load readonly diagram and redirect to new diagram
        alert(t('dialog.readOnly.failed'));
        window.location.href = '/';
      }
    };
    loadReadonlyDiagram();
  }, [readonlyDiagramId, serverStorageAvailable]);

  // Update diagramData when loaded icons change
  useEffect(() => {
    setDiagramData((prev) => {
      return {
        ...prev,
        icons: [
          ...iconPackManager.loadedIcons,
          ...(prev.icons || []).filter((icon) => {
            return icon.collection === 'imported';
          })
        ]
      };
    });
  }, [iconPackManager.loadedIcons]);

  // Load diagrams from localStorage on component mount
  useEffect(() => {
    const savedDiagrams = localStorage.getItem('archflow-diagrams');
    if (savedDiagrams) {
      setDiagrams(JSON.parse(savedDiagrams));
    }

    // Load last opened diagram metadata (data is already loaded in state initialization)
    const lastOpenedId = localStorage.getItem('archflow-last-opened');

    if (lastOpenedId && savedDiagrams) {
      try {
        const allDiagrams = JSON.parse(savedDiagrams);
        const lastDiagram = allDiagrams.find((d: SavedDiagram) => {
          return d.id === lastOpenedId;
        });
        if (lastDiagram) {
          setCurrentDiagram(lastDiagram);
          setDiagramName(lastDiagram.name);
          // Also set currentModel to match diagramData
          setCurrentModel(diagramData);
        }
      } catch (e) {
        console.error('Failed to restore last diagram metadata:', e);
      }
    }
  }, [diagramData]);

  // Save diagrams to localStorage whenever they change
  useEffect(() => {
    try {
      // Store diagrams without the full icon data
      const diagramsToStore = diagrams.map((d) => {
        return {
          ...d,
          data: {
            ...d.data,
            icons: [] // Don't store icons with each diagram
          }
        };
      });
      localStorage.setItem(
        'archflow-diagrams',
        JSON.stringify(diagramsToStore)
      );
    } catch (e) {
      console.error('Failed to save diagrams:', e);
      if (e instanceof DOMException && e.name === 'QuotaExceededError') {
        alert(t('alert.quotaExceeded'));
      }
    }
  }, [diagrams]);

  const saveDiagram = () => {
    if (!diagramName.trim()) {
      alert(t('alert.enterDiagramName'));
      return;
    }

    // Check if a diagram with this name already exists (excluding current)
    const existingDiagram = diagrams.find((d) => {
      return d.name === diagramName.trim() && d.id !== currentDiagram?.id;
    });

    if (existingDiagram) {
      const confirmOverwrite = window.confirm(
        t('alert.diagramExists', { name: diagramName })
      );
      if (!confirmOverwrite) {
        return;
      }
    }

    // Construct save data - include only imported icons
    const importedIcons = (
      currentModel?.icons ||
      diagramData.icons ||
      []
    ).filter((icon) => {
      return icon.collection === 'imported';
    });

    const savedData = {
      title: diagramName,
      icons: importedIcons, // Save only imported icons with diagram
      colors: currentModel?.colors || diagramData.colors || [],
      items: currentModel?.items || diagramData.items || [],
      views: currentModel?.views || diagramData.views || [],
      fitToScreen: true
    };

    const newDiagram: SavedDiagram = {
      id: currentDiagram?.id || Date.now().toString(),
      name: diagramName,
      data: savedData,
      createdAt: currentDiagram?.createdAt || new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };

    if (currentDiagram) {
      // Update existing diagram
      setDiagrams(
        diagrams.map((d) => {
          return d.id === currentDiagram.id ? newDiagram : d;
        })
      );
    } else if (existingDiagram) {
      // Replace existing diagram with same name
      setDiagrams(
        diagrams.map((d) => {
          return d.id === existingDiagram.id
            ? {
                ...newDiagram,
                id: existingDiagram.id,
                createdAt: existingDiagram.createdAt
              }
            : d;
        })
      );
      newDiagram.id = existingDiagram.id;
      newDiagram.createdAt = existingDiagram.createdAt;
    } else {
      // Add new diagram
      setDiagrams([...diagrams, newDiagram]);
    }

    setCurrentDiagram(newDiagram);
    setShowSaveDialog(false);
    setHasUnsavedChanges(false);
    markDiagramSynced();
    setLastAutoSave(new Date());

    // Save as last opened
    try {
      localStorage.setItem('archflow-last-opened', newDiagram.id);
      localStorage.setItem(
        'archflow-last-opened-data',
        JSON.stringify(newDiagram.data)
      );
    } catch (e) {
      console.error('Failed to save diagram:', e);
      if (e instanceof DOMException && e.name === 'QuotaExceededError') {
        alert(t('alert.storageFull'));
        setShowStorageManager(true);
      }
    }
  };

  const loadDiagram = async (
    diagram: SavedDiagram,
    skipUnsavedCheck = false
  ) => {
    if (
      !skipUnsavedCheck &&
      hasUnsavedChanges &&
      !window.confirm(t('alert.unsavedChanges'))
    ) {
      return;
    }

    // Auto-detect and load required icon packs
    await iconPackManager.loadPacksForDiagram(diagram.data.items || []);

    // Merge imported icons with loaded icon set
    const importedIcons = (diagram.data.icons || []).filter((icon: any) => {
      return icon.collection === 'imported';
    });
    const mergedIcons = [...iconPackManager.loadedIcons, ...importedIcons];
    const dataWithIcons = {
      ...diagram.data,
      icons: mergedIcons
    };

    beginEditorReload();
    setCurrentDiagram(diagram);
    setDiagramName(diagram.name);
    setDiagramData(dataWithIcons);
    setCurrentModel(dataWithIcons);
    setFossflowKey((prev) => {
      return prev + 1;
    }); // Force re-render of FossFLOW
    setShowLoadDialog(false);
    setHasUnsavedChanges(false);
    markDiagramSynced();

    // Save as last opened (without icons)
    try {
      localStorage.setItem('archflow-last-opened', diagram.id);
      localStorage.setItem(
        'archflow-last-opened-data',
        JSON.stringify(diagram.data)
      );
    } catch (e) {
      console.error('Failed to save last opened:', e);
    }
  };

  const deleteDiagram = (id: string) => {
    if (window.confirm(t('alert.confirmDelete'))) {
      setDiagrams(
        diagrams.filter((d) => {
          return d.id !== id;
        })
      );
      if (currentDiagram?.id === id) {
        setCurrentDiagram(null);
        setDiagramName('');
      }
    }
  };

  const newDiagram = () => {
    const message = hasUnsavedChanges
      ? t('alert.unsavedChangesExport')
      : t('alert.createNewDiagram');

    if (window.confirm(message)) {
      const emptyDiagram: DiagramData = {
        title: 'Untitled Diagram',
        icons: iconPackManager.loadedIcons, // Use currently loaded icons
        colors: defaultColors,
        items: [],
        views: [],
        fitToScreen: true
      };
      beginEditorReload();
      setDiagramCanEdit(true);
      setCurrentDiagram(null);
      setDiagramName('');
      setDiagramData(emptyDiagram);
      setCurrentModel(emptyDiagram); // Reset current model too
      setFossflowKey((prev) => {
        return prev + 1;
      }); // Force re-render of FossFLOW
      setHasUnsavedChanges(false);
      markDiagramSynced();

      // Clear last opened
      localStorage.removeItem('archflow-last-opened');
      localStorage.removeItem('archflow-last-opened-data');
    }
  };

  const handleModelUpdated = (model: any) => {
    // Store the current model state whenever it updates
    // The model from Isoflow contains the COMPLETE state including all icons

    // Simply store the complete model as-is since it has everything
    const updatedModel = {
      title: model.title || diagramName || 'Untitled',
      icons: model.icons || [], // This already includes ALL icons (default + imported)
      colors: model.colors || defaultColors,
      items: model.items || [],
      views: model.views || [],
      fitToScreen: true
    };

    setCurrentModel(updatedModel);
    setDiagramData(updatedModel);

    const snapshot = JSON.stringify(updatedModel);
    if (expectingSyncRef.current) {
      // First call after a known load/save point - establishes the new baseline,
      // doesn't count as a user edit even if it differs from the previous snapshot.
      expectingSyncRef.current = false;
    } else if (
      !isReadonlyUrl &&
      lastModelSnapshotRef.current !== null &&
      snapshot !== lastModelSnapshotRef.current
    ) {
      setHasUnsavedChanges(true);
    }
    lastModelSnapshotRef.current = snapshot;
  };

  // "Export JSON" in the hamburger (☰) menu opens this app's export dialog,
  // which also bundles imported icons and uses the diagram's name.
  const openExportDialog = useCallback(() => {
    setShowExportDialog(true);
  }, []);

  const exportDiagram = () => {
    // Use the most recent model data - prefer currentModel as it gets updated by handleModelUpdated
    const modelToExport = currentModel || diagramData;

    // Get ALL icons from the current model (which includes both default and imported)
    const allModelIcons = modelToExport.icons || [];

    // For safety, also check diagramData for any imported icons not in currentModel
    const diagramImportedIcons = (diagramData.icons || []).filter((icon) => {
      return icon.collection === 'imported';
    });

    // Create a map to deduplicate icons by ID, preferring the ones from currentModel
    const iconMap = new Map();

    // First add all icons from the model (includes defaults + imported)
    allModelIcons.forEach((icon) => {
      iconMap.set(icon.id, icon);
    });

    // Then add any imported icons from diagramData that might be missing
    diagramImportedIcons.forEach((icon) => {
      if (!iconMap.has(icon.id)) {
        iconMap.set(icon.id, icon);
      }
    });

    // Get all unique icons
    const allIcons = Array.from(iconMap.values());

    const exportData = {
      title: diagramName || modelToExport.title || 'Exported Diagram',
      icons: allIcons, // Include ALL icons (default + imported) for portability
      colors: modelToExport.colors || [],
      items: modelToExport.items || [],
      views: modelToExport.views || [],
      fitToScreen: true
    };

    const jsonString = JSON.stringify(exportData, null, 2);

    // Create a blob and download link
    const blob = new Blob([jsonString], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${diagramName || 'diagram'}-${new Date().toISOString().split('T')[0]}.json`;
    a.click();
    URL.revokeObjectURL(url);

    setShowExportDialog(false);
    setHasUnsavedChanges(false); // Mark as saved after export
    markDiagramSynced();
  };

  const handleDiagramManagerLoad = async (id: string, data: any) => {
    console.log(`App: handleDiagramManagerLoad called for diagram ${id}`);

    /**
     * Icon Persistence Strategy:
     *
     * NEW BEHAVIOR (after this fix):
     * - Server storage saves ALL icons (default collections + imported custom icons)
     * - When loading, if we detect default collection icons, use ALL icons from server
     * - This preserves imported custom icons without data loss
     *
     * BACKWARD COMPATIBILITY (for old saves):
     * - Old format only saved imported icons (collection='imported')
     * - If no default icons detected, merge imported icons with current defaults
     * - This ensures old diagrams still load correctly
     *
     * DETECTION:
     * - Check if loaded icons contain any default collection (isoflow, aws, gcp, etc.)
     * - If yes: New format, use all icons from server
     * - If no: Old format, merge imported with defaults
     */
    const loadedIcons = data.icons || [];
    console.log(`App: Server sent ${loadedIcons.length} icons`);

    // Auto-detect and load required icon packs
    await iconPackManager.loadPacksForDiagram(data.items || []);

    // Built-in icons saved with the diagram (old isoflow pack or an older
    // ArchFlow set) are swapped for the current ones - same ids, new
    // drawings. Imported and icon-pack icons from the file are kept.
    const finalIcons = withCurrentBuiltInIcons(loadedIcons, iconPackManager.loadedIcons);
    console.log(`App: Using ${finalIcons.length} icons (current built-in + kept from file)`);

    // The server says whether this user may change this diagram
    setDiagramCanEdit(data._permissions?.canEdit !== false);
    const { _permissions, ...fileData } = data;
    const mergedData: DiagramData = {
      ...fileData,
      title: data.title || data.name || 'Loaded Diagram',
      icons: finalIcons,
      colors: data.colors?.length ? data.colors : defaultColors,
      fitToScreen: data.fitToScreen !== false
    };

    const newDiagram = {
      id,
      name: data.name || 'Loaded Diagram',
      data: mergedData,
      createdAt: data.created || new Date().toISOString(),
      updatedAt: data.lastModified || new Date().toISOString()
    };

    console.log(`App: Setting all state for diagram ${id}`);

    // Use a single batch of state updates to minimize re-render issues
    // Update diagram data and increment key in the same render cycle
    beginEditorReload();
    setDiagramName(newDiagram.name);
    setCurrentDiagram(newDiagram);
    setCurrentModel(mergedData);
    setHasUnsavedChanges(false);
    markDiagramSynced();

    // Update diagramData and key together
    // This ensures Isoflow gets the correct data with the new key
    setDiagramData(mergedData);
    setFossflowKey((prev) => {
      const newKey = prev + 1;
      console.log(`App: Updated fossflowKey from ${prev} to ${newKey}`);
      return newKey;
    });

    console.log(
      `App: Finished loading diagram ${id}, final icon count: ${finalIcons.length}`
    );
  };

  const handleDiagramManagerSaved = (id: string, name: string, data: any) => {
    setCurrentDiagram({
      id,
      name,
      data,
      createdAt: currentDiagram?.id === id ? currentDiagram.createdAt : new Date().toISOString(),
      updatedAt: new Date().toISOString()
    });
    setDiagramName(name);
    setHasUnsavedChanges(false);
    markDiagramSynced();
  };

  // i18n
  const { t, i18n } = useTranslation('app');
  
  // Get locale with fallback to en-US if not found
  const currentLocale = allLocales[i18n.language as keyof typeof allLocales] || allLocales['en-US'];

  // Auto-save functionality
  useEffect(() => {
    if (!currentModel || !hasUnsavedChanges || !currentDiagram) return;

    const autoSaveTimer = setTimeout(() => {
      // Include imported icons in auto-save
      const importedIcons = (
        currentModel?.icons ||
        diagramData.icons ||
        []
      ).filter((icon) => {
        return icon.collection === 'imported';
      });

      const savedData = {
        title: diagramName || currentDiagram.name,
        icons: importedIcons, // Save imported icons in auto-save
        colors: currentModel.colors || [],
        items: currentModel.items || [],
        views: currentModel.views || [],
        fitToScreen: true
      };

      const updatedDiagram: SavedDiagram = {
        ...currentDiagram,
        data: savedData,
        updatedAt: new Date().toISOString()
      };

      setDiagrams((prevDiagrams) => {
        return prevDiagrams.map((d) => {
          return d.id === currentDiagram.id ? updatedDiagram : d;
        });
      });

      // Update last opened data
      try {
        localStorage.setItem(
          'archflow-last-opened-data',
          JSON.stringify(savedData)
        );
        setLastAutoSave(new Date());
        setHasUnsavedChanges(false);
        markDiagramSynced();
      } catch (e) {
        console.error('Auto-save failed:', e);
        if (e instanceof DOMException && e.name === 'QuotaExceededError') {
          alert(t('alert.autoSaveFailed'));
          setShowStorageManager(true);
        }
      }
    }, 5000); // Auto-save after 5 seconds of changes

    return () => {
      return clearTimeout(autoSaveTimer);
    };
  }, [currentModel, hasUnsavedChanges, currentDiagram, diagramName]);

  // Warn before closing if there are unsaved changes
  useEffect(() => {
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (hasUnsavedChanges) {
        e.preventDefault();
        e.returnValue = t('alert.beforeUnload');
        return e.returnValue;
      }
    };

    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => {
      return window.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, [hasUnsavedChanges]);

  // Desktop app: a short note once an exported file is really on disk
  const [toast, setToast] = useState<{ text: string; error: boolean } | null>(null);
  useEffect(() => {
    const api = (window as any).electronAPI;
    if (!api?.onDownloadDone) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const off = api.onDownloadDone((info: { state: string; name: string }) => {
      if (info.state === 'cancelled') return;
      const ok = info.state === 'completed';
      setToast({
        text: t(ok ? 'alert.fileSaved' : 'alert.fileSaveFailed', { name: info.name }),
        error: !ok
      });
      clearTimeout(timer);
      timer = setTimeout(() => {
        setToast(null);
      }, 4000);
    });
    return () => {
      clearTimeout(timer);
      off?.();
    };
  }, [t]);

  // "Save" (top bar, ☰ menu, Ctrl+S): quick-save the open diagram, or ask
  // for a name when it has never been saved
  const handleSave = async () => {
    // Viewers, and diagrams shared to view only, can't be saved
    if (!auth.canEdit || !diagramCanEdit) return;
    if (serverStorageAvailable) {
      if (!currentDiagram) {
        setShowDiagramManager(true);
        return;
      }
      try {
        const data = { ...(currentModel || diagramData), name: currentDiagram.name };
        const savedId = await storageManager
          .getStorage()
          .saveDiagram(currentDiagram.id, data as any);
        handleDiagramManagerSaved(savedId, currentDiagram.name, data);
      } catch (err) {
        console.error('Save failed:', err);
        setShowDiagramManager(true);
      }
      return;
    }
    if (currentDiagram) {
      saveDiagram();
    } else {
      setShowSaveDialog(true);
    }
  };

  // "My diagrams" (top bar, ☰ menu, Ctrl+O)
  const openMyDiagrams = () => {
    if (serverStorageAvailable) {
      setShowDiagramManager(true);
    } else {
      setShowLoadDialog(true);
    }
  };

  // Stable onModelUpdated for the editor: a new function on every render made
  // the editor report its model in an endless loop (hundreds of times a
  // second). It's rebuilt only when the editor is remounted, and ignores
  // reports from an editor instance that has already been replaced.
  const handleModelUpdatedRef = useRef(handleModelUpdated);
  handleModelUpdatedRef.current = handleModelUpdated;
  const onEditorModelUpdated = useMemo(() => {
    const generation = editorGenerationRef.current;
    return (model: any) => {
      if (generation !== editorGenerationRef.current) return;
      handleModelUpdatedRef.current(model);
    };
  }, [fossflowKey]);

  // Icon names and picker categories follow the UI language
  const editorInitialData = useMemo(() => {
    return { ...diagramData, icons: localizeIcons(diagramData.icons || [], i18n.language) };
  }, [diagramData, i18n.language]);
  const iconCategoryLabels = useMemo(() => {
    return getIconCategoryLabels(i18n.language);
  }, [i18n.language]);

  // Keep the latest handlers for the stable ☰ menu callbacks below
  const handlersRef = useRef({ handleSave, openMyDiagrams, newDiagram });
  handlersRef.current = { handleSave, openMyDiagrams, newDiagram };

  const currentLanguage =
    supportedLanguages.find((l) => {
      return l.value === i18n.language;
    }) ?? supportedLanguages[0];

  // Entries the app adds to the editor's ☰ menu
  const menuItems = useMemo((): HostMenuItem[] => {
    const items: HostMenuItem[] = [
      {
        id: 'new-diagram',
        group: 'file',
        label: t('nav.newDiagram'),
        icon: 'newDiagram',
        onClick: () => {
          handlersRef.current.newDiagram();
        }
      },
      {
        id: 'my-diagrams',
        group: 'file',
        label: t('nav.myDiagrams'),
        icon: 'library',
        shortcut: 'Ctrl+O',
        onClick: () => {
          handlersRef.current.openMyDiagrams();
        }
      },
      {
        id: 'save',
        group: 'file',
        label: t('nav.save'),
        icon: 'save',
        shortcut: 'Ctrl+S',
        onClick: () => {
          handlersRef.current.handleSave();
        }
      },
      {
        id: 'language',
        group: 'app',
        label: `${t('nav.language')}: ${currentLanguage.label}`,
        icon: 'language',
        onClick: () => {
          setShowLanguageDialog(true);
        }
      },
      // ArchFlow with logins: the account, the admin panel, logging in/out
      ...(auth.mode === 'local' && auth.user
        ? [
            {
              id: 'account',
              group: 'app' as const,
              label: t('account.title'),
              icon: 'account',
              onClick: () => {
                setShowAccount(true);
              }
            },
            ...(auth.isAdmin
              ? [
                  {
                    id: 'admin',
                    group: 'app' as const,
                    label: t('admin.title'),
                    icon: 'users',
                    onClick: () => {
                      setShowAdmin(true);
                    }
                  }
                ]
              : []),
            {
              id: 'logout',
              group: 'app' as const,
              label: t('auth.logout'),
              icon: 'logout',
              onClick: () => {
                void auth.logout();
              }
            }
          ]
        : []),
      ...(auth.guest
        ? [
            {
              id: 'login',
              group: 'app' as const,
              label: t('auth.loginButton'),
              icon: 'login',
              onClick: () => {
                auth.showLogin();
              }
            }
          ]
        : [])
    ];
    // Viewers don't get "Save"
    return items.filter((item) => {
      return (auth.canEdit && diagramCanEdit) || item.id !== 'save';
    });
  }, [t, currentLanguage, auth, diagramCanEdit]);

  const changeLanguage = (lng: string) => {
    setShowLanguageDialog(false);
    if (lng === i18n.language) return;
    i18n.changeLanguage(lng);
    localStorage.setItem('i18nextLng', lng);
  };

  // Keyboard shortcuts
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Ctrl+S or Cmd+S for Save
      if ((e.ctrlKey || e.metaKey) && e.key === 's') {
        e.preventDefault();

        handlersRef.current.handleSave();
      }

      // Ctrl+O or Cmd+O: My diagrams
      if ((e.ctrlKey || e.metaKey) && e.key === 'o') {
        e.preventDefault();
        handlersRef.current.openMyDiagrams();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      return window.removeEventListener('keydown', handleKeyDown);
    };
  }, [currentDiagram, hasUnsavedChanges]);

  return (
    <div className="App">
      {toast && (
        <div className={`app-toast${toast.error ? ' is-error' : ''}`} role="status">
          {toast.error ? '⚠ ' : '✓ '}
          {toast.text}
        </div>
      )}
      <div className="toolbar">
        {/* Slim top bar: diagram name + save state, then Save and My diagrams.
            Everything else (new diagram, export, language...) is in the ☰ menu. */}
        <span className="current-diagram">
          {isReadonlyUrl ? (
            <span>
              {t('status.current')}: {diagramName}
            </span>
          ) : (
            <>
              <strong>
                {currentDiagram ? currentDiagram.name : diagramName || t('status.untitled')}
              </strong>
              <span
                className={`save-state ${hasUnsavedChanges ? 'is-modified' : 'is-saved'}`}
              >
                {hasUnsavedChanges ? `● ${t('status.modified')}` : `✓ ${t('status.saved')}`}
              </span>
              {!serverStorageAvailable && !auth.guest && (
                <span className="session-note">({t('status.sessionStorageNote')})</span>
              )}
            </>
          )}
        </span>
        {isReadonlyUrl && (
          <div
            style={{
              color: 'black',
              padding: '8px 16px',
              borderRadius: '4px',
              fontWeight: 'bold',
              border: '2px solid #000000'
            }}
          >
            {t('dialog.readOnly.mode')}
          </div>
        )}
        {!isReadonlyUrl && auth.mode === 'local' && (!auth.canEdit || !diagramCanEdit) && (
          <span className="guest-note">{t('auth.viewerNote')}</span>
        )}
        {auth.guest && <span className="guest-note">{t('auth.guestNote')}</span>}
        {!isReadonlyUrl && (
          <>
            {auth.canEdit && diagramCanEdit && (
              <button
                className={`toolbar-btn ${hasUnsavedChanges ? 'primary' : ''}`}
                onClick={handleSave}
                title={`${t('nav.save')} (Ctrl+S)`}
              >
                <UiIcon name="save" size={18} /> {t('nav.save')}
              </button>
            )}
            <button
              className="toolbar-btn"
              onClick={openMyDiagrams}
              title={`${t('nav.myDiagrams')} (Ctrl+O)`}
            >
              <UiIcon name="library" size={18} /> {t('nav.myDiagrams')}
            </button>
          </>
        )}
        {auth.user && (
          <button
            className="toolbar-btn account-chip"
            onClick={() => {
              setShowAccount(true);
            }}
            title={`${auth.user.email} · ${t(`auth.role.${auth.user.role}`)}`}
          >
            <UiIcon name="account" size={18} /> {auth.user.name || auth.user.email}
          </button>
        )}
        {auth.guest && (
          <button className="toolbar-btn" onClick={auth.showLogin}>
            <UiIcon name="login" size={18} /> {t('auth.loginButton')}
          </button>
        )}
      </div>
      <div className="fossflow-container">
        <Isoflow
          key={`${fossflowKey}-${i18n.language}`}
          initialData={editorInitialData}
          iconCategoryLabels={iconCategoryLabels}
          onModelUpdated={onEditorModelUpdated}
          editorMode={isReadonlyUrl || !auth.canEdit || !diagramCanEdit ? 'EXPLORABLE_READONLY' : 'EDITABLE'}
          mainMenuOptions={MAIN_MENU_OPTIONS}
          onExportJson={openExportDialog}
          menuItems={menuItems}
          locale={currentLocale}
          iconPackManager={{
            lazyLoadingEnabled: iconPackManager.lazyLoadingEnabled,
            onToggleLazyLoading: iconPackManager.toggleLazyLoading,
            packInfo: Object.values(iconPackManager.packInfo),
            enabledPacks: iconPackManager.enabledPacks,
            onTogglePack: (packName: string, enabled: boolean) => {
              iconPackManager.togglePack(packName as any, enabled);
            }
          }}
        />
      </div>

      {/* Save Dialog */}
      {showSaveDialog && (
        <div className="dialog-overlay">
          <div className="dialog">
            <h2>{t('dialog.save.title')}</h2>
            <div
              style={{
                backgroundColor: '#fff3cd',
                border: '1px solid #ffeeba',
                padding: '15px',
                borderRadius: '4px',
                marginBottom: '20px'
              }}
            >
              <strong>⚠️ {t('dialog.save.warningTitle')}:</strong>{' '}
              {t('dialog.save.warningMessage')}
              <br />
              <span
                dangerouslySetInnerHTML={{
                  __html: t('dialog.save.warningExport')
                }}
              />
            </div>
            <input
              type="text"
              placeholder={t('dialog.save.placeholder')}
              value={diagramName}
              onChange={(e) => {
                return setDiagramName(e.target.value);
              }}
              onKeyDown={(e) => {
                return e.key === 'Enter' && saveDiagram();
              }}
              autoFocus
            />
            <div className="dialog-buttons">
              <button onClick={saveDiagram}>{t('dialog.save.btnSave')}</button>
              <button
                onClick={() => {
                  return setShowSaveDialog(false);
                }}
              >
                {t('dialog.save.btnCancel')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Load Dialog */}
      {showLoadDialog && (
        <div className="dialog-overlay">
          <div className="dialog">
            <h2>{t('dialog.load.title')}</h2>
            <div
              style={{
                backgroundColor: '#fff3cd',
                border: '1px solid #ffeeba',
                padding: '15px',
                borderRadius: '4px',
                marginBottom: '20px'
              }}
            >
              <strong>⚠️ {t('dialog.load.noteTitle')}:</strong>{' '}
              {t('dialog.load.noteMessage')}
            </div>
            <div className="diagram-list">
              {diagrams.length === 0 ? (
                <p>{t('dialog.load.noSavedDiagrams')}</p>
              ) : (
                diagrams.map((diagram) => {
                  return (
                    <div key={diagram.id} className="diagram-item">
                      <div>
                        <strong>{diagram.name}</strong>
                        <br />
                        <small>
                          {t('dialog.load.updated')}:{' '}
                          {new Date(diagram.updatedAt).toLocaleString()}
                        </small>
                      </div>
                      <div className="diagram-actions">
                        <button
                          onClick={() => {
                            return loadDiagram(diagram, false);
                          }}
                        >
                          {t('dialog.load.btnLoad')}
                        </button>
                        <button
                          onClick={() => {
                            return deleteDiagram(diagram.id);
                          }}
                        >
                          {t('dialog.load.btnDelete')}
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
            <div className="dialog-buttons">
              <button
                onClick={() => {
                  return setShowLoadDialog(false);
                }}
              >
                {t('dialog.load.btnClose')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Export Dialog */}
      {showExportDialog && (
        <div className="dialog-overlay">
          <div className="dialog">
            <h2>{t('dialog.export.title')}</h2>
            <div
              style={{
                backgroundColor: '#d4edda',
                border: '1px solid #c3e6cb',
                padding: '15px',
                borderRadius: '8px',
                marginBottom: '20px'
              }}
            >
              <p style={{ margin: '0 0 10px 0' }}>
                <strong>✅ {t('dialog.export.recommendedTitle')}:</strong>{' '}
                {t('dialog.export.recommendedMessage')}
              </p>
              <p style={{ margin: 0, fontSize: '14px', color: '#155724' }}>
                {t('dialog.export.noteMessage')}
              </p>
            </div>
            <div className="dialog-buttons">
              <button onClick={exportDiagram}>
                {t('dialog.export.btnDownload')}
              </button>
              <button
                onClick={() => {
                  return setShowExportDialog(false);
                }}
              >
                {t('dialog.export.btnCancel')}
              </button>
            </div>
          </div>
        </div>
      )}

      {showAccount && (
        <AccountDialog
          onClose={() => {
            setShowAccount(false);
          }}
        />
      )}
      {showAdmin && (
        <AdminDialog
          onClose={() => {
            setShowAdmin(false);
          }}
        />
      )}

      {showLanguageDialog && (
        <div
          className="dialog-overlay"
          onClick={() => {
            setShowLanguageDialog(false);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') setShowLanguageDialog(false);
          }}
        >
          <div
            className="dialog language-dialog"
            role="dialog"
            aria-label={t('nav.language')}
            onClick={(e) => {
              e.stopPropagation();
            }}
          >
            <h2>{t('nav.language')}</h2>
            <div className="language-list">
              {supportedLanguages.map((lang) => {
                const active = lang.value === currentLanguage.value;
                return (
                  <button
                    key={lang.value}
                    className={active ? 'active' : undefined}
                    aria-pressed={active}
                    autoFocus={active}
                    onClick={() => {
                      changeLanguage(lang.value);
                    }}
                  >
                    {lang.label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Storage Manager */}
      {showStorageManager && (
        <StorageManager
          onClose={() => {
            return setShowStorageManager(false);
          }}
        />
      )}

      {/* Diagram Manager */}
      {showDiagramManager && (
        <DiagramManager
          onLoadDiagram={handleDiagramManagerLoad}
          onSaved={handleDiagramManagerSaved}
          currentDiagramId={currentDiagram?.id}
          currentDiagramName={currentDiagram?.name || diagramName}
          currentDiagramData={currentModel || diagramData}
          onClose={() => {
            return setShowDiagramManager(false);
          }}
        />
      )}
    </div>
  );
}

export default App;
