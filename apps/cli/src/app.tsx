import { useRenderer } from "@opentui/react";
import { useEffect } from "react";
import { RouterProvider } from "react-router";
import { DialogProvider } from "./components/dialog";
import { ToastProvider } from "./components/toast";
import { watchDefinitionFiles } from "./lib/definition-files";
import { ModelSelectionProvider } from "./lib/model-selection";
import { cleanPastes } from "./lib/plain-paste";
import { ThemeProvider } from "./lib/theme";
import { startToolServices } from "./lib/tool-services";
import { TuiLayerManagerProvider } from "./lib/tui-layer-manager";
import { router } from "./routes/router";

export function App() {
  const renderer = useRenderer();
  useEffect(() => cleanPastes(renderer), [renderer]);
  useEffect(() => startToolServices(), []);
  useEffect(() => watchDefinitionFiles(), []);

  return (
    <TuiLayerManagerProvider>
      <ThemeProvider>
        <ToastProvider>
          <ModelSelectionProvider>
            <DialogProvider>
              <RouterProvider router={router} />
            </DialogProvider>
          </ModelSelectionProvider>
        </ToastProvider>
      </ThemeProvider>
    </TuiLayerManagerProvider>
  );
}
