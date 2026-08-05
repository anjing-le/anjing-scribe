import type { ScribeDesktopApi } from "../../shared/contracts";

declare global {
  interface Window {
    scribe?: ScribeDesktopApi;
  }
}

export {};
