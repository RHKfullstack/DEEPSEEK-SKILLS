// The screens' only door to the desktop. electron/preload.cjs puts these functions on window.desktop;
// nothing else from Node or Electron is reachable from a screen.
import { useEffect, useLayoutEffect, useRef } from "react";

export interface FileFilter {
  name: string;
  extensions: string[];
}

export interface Desktop {
  /** Ask where to save, then write the text there. Resolves the saved path, or null when the user cancels. */
  saveTextFile(suggestedName: string, text: string, filters?: FileFilter[]): Promise<string | null>;
  /** Ask for a file and read it as text. Resolves null when the user cancels. */
  openTextFile(filters?: FileFilter[]): Promise<{ name: string; text: string } | null>;
  /** Open an https or mailto link in the user's browser or mail app. */
  openExternal(url: string): Promise<void>;
  info(): Promise<{ name: string; version: string }>;
  /** Listen for application-menu commands (electron/menu.mjs). Returns the function that stops listening. */
  onMenu(handler: (command: string) => void): () => void;
}

declare global {
  interface Window {
    desktop?: Desktop;
  }
}

export function desktop(): Desktop {
  if (!window.desktop) throw new Error("window.desktop is missing: the preload did not run. Open the app with Electron (npm start), not in a browser.");
  return window.desktop;
}

/** Run a handler when its application-menu command is chosen. Mount it once, in the layout. */
export function useMenuCommands(handlers: Record<string, () => void>): void {
  const current = useRef(handlers);
  useLayoutEffect(() => {
    current.current = handlers;
  });
  useEffect(() => desktop().onMenu((command) => current.current[command]?.()), []);
}
