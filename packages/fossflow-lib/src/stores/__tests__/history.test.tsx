import React from 'react';
import { renderHook, act } from '@testing-library/react';
import { ModelProvider, useModelStore } from 'src/stores/modelStore';
import { SceneProvider, useSceneStore } from 'src/stores/sceneStore';

// Undo and redo on the real stores: every change saves the state before it,
// undo and redo walk back and forth, and a new change drops what was undone.
describe('undo and redo', () => {
  const modelHook = () => {
    return renderHook(
      () => {
        return useModelStore((s) => {
          return s;
        });
      },
      { wrapper: ({ children }) => <ModelProvider>{children}</ModelProvider> }
    );
  };

  it('model: undo steps back one change at a time and redo goes forward again', () => {
    const { result } = modelHook();
    const title = () => {
      return result.current.title;
    };
    const start = title();

    act(() => result.current.actions.set({ title: 'A' }));
    act(() => result.current.actions.set({ title: 'B' }));
    act(() => result.current.actions.set({ title: 'C' }));
    expect(title()).toBe('C');

    act(() => {
      result.current.actions.undo();
    });
    expect(title()).toBe('B');
    act(() => {
      result.current.actions.undo();
    });
    expect(title()).toBe('A');

    act(() => {
      result.current.actions.redo();
    });
    expect(title()).toBe('B');
    act(() => {
      result.current.actions.redo();
    });
    expect(title()).toBe('C');
    expect(result.current.actions.canRedo()).toBe(false);

    // All the way back, then all the way forward
    act(() => {
      while (result.current.actions.undo()) {
        // keep undoing
      }
    });
    expect(title()).toBe(start);
    act(() => {
      while (result.current.actions.redo()) {
        // keep redoing
      }
    });
    expect(title()).toBe('C');
  });

  it('model: a new change after undo drops the undone changes', () => {
    const { result } = modelHook();
    act(() => result.current.actions.set({ title: 'A' }));
    act(() => result.current.actions.set({ title: 'B' }));
    act(() => {
      result.current.actions.undo();
    });
    expect(result.current.title).toBe('A');
    act(() => result.current.actions.set({ title: 'X' }));
    expect(result.current.actions.canRedo()).toBe(false);
    act(() => {
      result.current.actions.undo();
    });
    expect(result.current.title).toBe('A');
  });

  it('model: changes saved with skipHistory are undone by the save before them', () => {
    // This is how the editor works: saveToHistory() first, then set(..., true)
    const { result } = modelHook();
    act(() => {
      result.current.actions.saveToHistory();
      result.current.actions.set({ title: 'A' }, true);
    });
    act(() => {
      result.current.actions.undo();
    });
    expect(result.current.title).not.toBe('A');
    act(() => {
      result.current.actions.redo();
    });
    expect(result.current.title).toBe('A');
  });

  it('scene: undo and redo restore connectors', () => {
    const { result } = renderHook(
      () => {
        return useSceneStore((s) => {
          return s;
        });
      },
      { wrapper: ({ children }) => <SceneProvider>{children}</SceneProvider> }
    );
    const path = { tiles: [], rectangle: { from: { x: 0, y: 0 }, to: { x: 1, y: 0 } } };
    act(() => result.current.actions.set({ connectors: { c1: { path } } }));
    expect(Object.keys(result.current.connectors)).toEqual(['c1']);
    act(() => {
      result.current.actions.undo();
    });
    expect(Object.keys(result.current.connectors)).toEqual([]);
    act(() => {
      result.current.actions.redo();
    });
    expect(Object.keys(result.current.connectors)).toEqual(['c1']);
  });
});
