import { useEffect } from "react";
import { RouterProvider } from "react-router";
import { DialogProvider } from "./components/dialog";
import { ToastProvider } from "./components/toast";
import { refreshCommandFiles } from "./lib/command-files";
import { ModelSelectionProvider } from "./lib/model-selection";
import { ThemeProvider } from "./lib/theme";
import { startToolServices } from "./lib/tool-services";
import { TuiLayerManagerProvider } from "./lib/tui-layer-manager";
import { router } from "./routes/router";

export function App() {
  useEffect(() => startToolServices(), []);
  useEffect(() => void refreshCommandFiles(), []);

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
