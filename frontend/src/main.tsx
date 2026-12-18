import { useEffect, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import type { Wire } from "@ezenki/deploy-commander-installer-interface";
import "@ezenki/deploy-commander-manager-sdk-react/styles.css";
import { App } from "./App";
import { readManagerConfig } from "./config";
import { createRunAwareWire } from "./run-events";
import "./styles.css";

type WireFactory = () => Wire;
const defaultWireFactory: WireFactory = () => createRunAwareWire(async () => ({ ok: false, error: { message: "Unsupported interface call" } }));

export function ManagerInterfaceRoot({ embedded = window.parent !== window, wireFactory = defaultWireFactory }: { embedded?: boolean; wireFactory?: WireFactory }): ReactNode {
  const [wire, setWire] = useState<Wire | null>(null);
  useEffect(() => {
    if (!embedded) return;
    const current = wireFactory();
    setWire(current);
    return () => current.end();
  }, [embedded, wireFactory]);

  if (!embedded) return <main className="dcmsdk-installer-shell"><div className="dcmsdk-installer-content"><h1 className="dcmsdk-installer-title">Open Cloudflare Manager in Deploy Commander</h1><p className="dcmsdk-installer-description">This interface needs Commander’s embedded manager context. Open Cloudflare Manager from your Deploy Commander workspace.</p></div></main>;
  if (!wire) return <main className="dcmsdk-installer-shell"><div className="dcmsdk-installer-content"><p role="status">Connecting to Deploy Commander…</p></div></main>;
  return <App wire={wire} config={readManagerConfig(import.meta.env)} />;
}

const rootElement = document.getElementById("root");
if (rootElement) createRoot(rootElement).render(<ManagerInterfaceRoot />);
