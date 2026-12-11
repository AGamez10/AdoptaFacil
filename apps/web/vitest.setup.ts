// Adds jest-dom matchers (toBeInTheDocument, toHaveClass, …) to Vitest's expect
// and polyfills the DOM APIs the shell's UI primitives touch under jsdom.
import '@testing-library/jest-dom/vitest';
import { afterEach, beforeAll, vi } from 'vitest';
import { cleanup } from '@testing-library/react';
import { preloadLazyPages } from './src/shell/router/lazy-page';
import { __setSeasonForTests } from './src/shell/season/season';

// La decoración de temporada depende de la fecha: en pruebas va apagada salvo
// en las que la encienden a propósito (shell/season).
__setSeasonForTests(null);

// Las pantallas privadas se cargan con import() (shell/router/lazy-page.ts):
// en pruebas se dejan listas antes de cada archivo para que pinten igual que
// cuando estaban en el paquete inicial. Sin rutas importadas, no carga nada.
beforeAll(() => preloadLazyPages(), 30_000);

// Unmount React trees between tests so the drawer/overlay portals don't leak.
afterEach(() => {
  cleanup();
  // La intención pendiente y la bienvenida viven en sessionStorage
  // (shell/auth/pending-intent.ts): no deben pasar de una prueba a otra.
  window.sessionStorage.clear();
  // Secciones del menú abiertas/cerradas (shell/layout/sidebar.tsx).
  window.localStorage.removeItem('adoptafacil.sidebar.sections');
});

// jsdom does not implement matchMedia; responsive helpers and some Radix
// primitives read it. Default to "no match" unless a test overrides it.
if (!window.matchMedia) {
  window.matchMedia = (query: string) =>
    ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }) as unknown as MediaQueryList;
}

// jsdom lacks a few DOM APIs that Radix primitives (Tabs/Select/Dialog) touch.
if (!('ResizeObserver' in globalThis)) {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}
if (!Element.prototype.scrollIntoView) {
  Element.prototype.scrollIntoView = vi.fn();
}
if (!Element.prototype.hasPointerCapture) {
  Element.prototype.hasPointerCapture = () => false;
}
if (!Element.prototype.releasePointerCapture) {
  Element.prototype.releasePointerCapture = () => {};
}
