"use client";

import { useEffect } from "react";
import { syncOfflineMode } from "@/lib/offline/field-bundle";

/**
 * Registra il Service Worker solo in produzione (HTTPS o localhost).
 * In dev lo deregistra: uno rimasto da un `npm start` sulla stessa porta continuerebbe
 * a intercettare tile, API e chunk (cache vecchie e scritture su disco a ogni richiesta).
 */
export default function ServiceWorkerRegister() {
  useEffect(() => {
    if (typeof window === "undefined" || !("serviceWorker" in navigator)) return;
    if (process.env.NODE_ENV !== "production") {
      void navigator.serviceWorker
        .getRegistrations()
        .then((regs) => Promise.all(regs.map((r) => r.unregister())))
        .catch(() => {});
      return;
    }
    void navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => {});
    syncOfflineMode();
  }, []);
  return null;
}
