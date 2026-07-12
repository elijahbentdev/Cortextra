import React from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { wsConnect } from "./ws";
import "./theme.css";

wsConnect();

if ("serviceWorker" in navigator && !location.hostname.includes("localhost-dev")) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch(() => undefined);
  });
}

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
