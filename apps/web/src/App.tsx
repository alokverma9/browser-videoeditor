import { useEffect, useState } from "react";
import { EditorShell } from "./app/EditorShell.js";
import { ErrorBoundary } from "./app/ErrorBoundary.js";
import { UnsupportedScreen } from "./app/UnsupportedScreen.js";
import { getEngineClient } from "./engine/engine-client.js";
import { checkBrowserCapabilities } from "./lib/capabilities.js";

const MIN_EDITOR_WIDTH = 1024;

function useIsDesktopViewport(): boolean {
  const [isDesktop, setIsDesktop] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth >= MIN_EDITOR_WIDTH : true,
  );

  useEffect(() => {
    const onResize = () => {
      setIsDesktop(window.innerWidth >= MIN_EDITOR_WIDTH);
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  return isDesktop;
}

/**
 * Root application component: checks browser/viewport requirements and mounts the editor shell.
 */
export function App() {
  const isDesktop = useIsDesktopViewport();
  const capabilities = checkBrowserCapabilities();
  const pathname = typeof window !== "undefined" ? window.location.pathname : "/";

  useEffect(() => {
    if (!capabilities.canRunEngine || !isDesktop || pathname === "/unsupported") {
      return;
    }
    void getEngineClient()
      .ping()
      .catch(() => {
        // Errors are surfaced through useProjectStore.lastError
      });
  }, [capabilities.canRunEngine, isDesktop, pathname]);

  return (
    <ErrorBoundary>
      {!capabilities.canRunEngine || pathname === "/unsupported" ? (
        <UnsupportedScreen mode="browser" missingFeatures={capabilities.missingFeatures} />
      ) : !isDesktop ? (
        <UnsupportedScreen mode="desktop" />
      ) : (
        <EditorShell />
      )}
    </ErrorBoundary>
  );
}
