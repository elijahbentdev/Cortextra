import { useEffect, useState } from "react";
import { GraphView } from "./graph/GraphView";
import { Panel } from "./panel/Panel";

// Tiny hash router: "#/" = graph, "#/panel/<tab>" = control panel (PRD-06).
export function useRoute(): [string, (r: string) => void] {
  const [route, setRoute] = useState(location.hash.slice(1) || "/");
  useEffect(() => {
    const onHash = () => setRoute(location.hash.slice(1) || "/");
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  return [route, (r) => { location.hash = r; }];
}

export function App() {
  const [route] = useRoute();

  // PRD-06 §10 keyboard: g graph, m memories, p playground, "," settings
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = document.activeElement;
      if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement ||
          (el instanceof HTMLElement && el.isContentEditable)) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "g") location.hash = "/";
      else if (e.key === "m") location.hash = "/panel/memories";
      else if (e.key === "p") location.hash = "/panel/playground";
      else if (e.key === ",") location.hash = "/panel/settings";
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  if (route.startsWith("/panel")) return <Panel tab={route.split("/")[2] ?? "memories"} />;
  return <GraphView />;
}
