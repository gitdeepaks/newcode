import type { KeyEvent } from "@opentui/core";
import { useKeyboard, useRenderer } from "@opentui/react";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

export type TuiLayerKeyHandler = (key: KeyEvent) => boolean | undefined;

type TuiLayer = {
  id: string;
  takesFocus: boolean;
  onKey?: TuiLayerKeyHandler;
};

type TuiLayerManagerContextValue = {
  focusedLayerId: string | null;
  registerLayer: (layer: TuiLayer) => () => void;
};

type TuiLayerManagerProviderProps = {
  children: ReactNode;
};

const TuiLayerManagerContext =
  createContext<TuiLayerManagerContextValue | null>(null);

export function TuiLayerManagerProvider({
  children,
}: TuiLayerManagerProviderProps) {
  const renderer = useRenderer();
  const [layers, setLayers] = useState<TuiLayer[]>([]);
  const focusedLayerId =
    layers.findLast((layer) => layer.takesFocus)?.id ?? null;

  const registerLayer = useCallback((layer: TuiLayer) => {
    setLayers((currentLayers) => [...currentLayers, layer]);

    return () => {
      setLayers((currentLayers) =>
        currentLayers.filter((currentLayer) => currentLayer.id !== layer.id),
      );
    };
  }, []);

  useKeyboard((key) => {
    for (const layer of [...layers].reverse()) {
      if (layer.onKey?.(key)) {
        return;
      }
    }

    if (key.ctrl && key.name === "c") {
      renderer.destroy();
    }
  });

  const value = useMemo<TuiLayerManagerContextValue>(
    () => ({ focusedLayerId, registerLayer }),
    [focusedLayerId, registerLayer],
  );

  return (
    <TuiLayerManagerContext.Provider value={value}>
      {children}
    </TuiLayerManagerContext.Provider>
  );
}

/**
 * Adds a layer that sees keys before the layers under it.
 *
 * A layer with a text field sets `takesFocus` and focuses the field while
 * `isFocused`: the topmost such layer has the keyboard. Layers that only
 * handle keys must not set it. A screen's layer registers after, so above,
 * the fields inside it (React runs child effects first), and would otherwise
 * keep them from ever being focused.
 */
export function useTuiLayer(options?: {
  onKey?: TuiLayerKeyHandler;
  takesFocus?: boolean;
}) {
  const context = useContext(TuiLayerManagerContext);
  const id = useId();
  const onKeyRef = useRef(options?.onKey);
  const takesFocus = options?.takesFocus === true;

  onKeyRef.current = options?.onKey;

  if (!context) {
    throw new Error("useTuiLayer must be used within TuiLayerManagerProvider");
  }

  const { focusedLayerId, registerLayer } = context;

  // In the same commit: a key that comes between a text field and its focus
  // reaches no field, and is lost.
  useLayoutEffect(() => {
    return registerLayer({
      id,
      takesFocus,
      onKey: (key) => onKeyRef.current?.(key),
    });
  }, [id, takesFocus, registerLayer]);

  return {
    isFocused: focusedLayerId === id,
  };
}
