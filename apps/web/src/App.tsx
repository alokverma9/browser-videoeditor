import { useEffect, useState } from "react";
import { pingEngine } from "./engine/engine-client.js";

type EngineState =
  | { status: "loading" }
  | { status: "ready"; version: string }
  | { status: "error"; message: string };

/**
 * Root application shell displaying the WASM engine ping status.
 */
export function App() {
  const [engine, setEngine] = useState<EngineState>({ status: "loading" });

  useEffect(() => {
    let cancelled = false;
    pingEngine()
      .then((version) => {
        if (!cancelled) {
          setEngine({ status: "ready", version });
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          const message = err instanceof Error ? err.message : String(err);
          setEngine({ status: "error", message });
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <main>
      <h1>FrameForge</h1>
      {engine.status === "loading" && <p>Loading engine…</p>}
      {engine.status === "ready" && <p data-testid="engine-version">Engine: {engine.version}</p>}
      {engine.status === "error" && <p role="alert">Engine error: {engine.message}</p>}
    </main>
  );
}
