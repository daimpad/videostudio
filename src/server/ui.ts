import type {IncomingMessage, Server, ServerResponse} from 'node:http';
import path from 'node:path';
import {createServer} from 'vite';

/**
 * Liefert die Oberfläche (src/ui) aus. Vite übersetzt TypeScript und React beim Abruf,
 * es gibt deshalb keinen Build-Schritt und nichts, was veralten könnte.
 * Vite läuft eingebettet im selben Prozess wie der Server, ohne eigenen Port:
 * Auch die Verbindung, die Vite zur Seite hält, läuft über den Server des Studios.
 */

export interface UiMiddleware {
  handler: (request: IncomingMessage, response: ServerResponse, next: (error?: unknown) => void) => void;
  close(): Promise<void>;
}

export async function createUiMiddleware(codeRoot: string, httpServer: Server): Promise<UiMiddleware> {
  const vite = await createServer({
    configFile: false,
    root: path.join(codeRoot, 'src', 'ui'),
    cacheDir: path.join(codeRoot, 'node_modules', '.vite-videostudio'),
    // Schriften und Logos liefert der Server selbst aus assets/.
    publicDir: false,
    appType: 'spa',
    logLevel: 'warn',
    clearScreen: false,
    server: {
      middlewareMode: true,
      // Kein automatisches Nachladen: Die Oberfläche ändert sich im Betrieb nicht.
      hmr: false,
      // Vite hält auch ohne Nachladen eine Verbindung zur Seite. Ohne diese Angabe öffnet es dafür
      // einen eigenen Port (24678) auf allen Netzwerkadressen. So läuft sie über den Server des Studios.
      ws: {server: httpServer},
      fs: {allow: [path.join(codeRoot, 'src'), path.join(codeRoot, 'node_modules')]},
    },
    optimizeDeps: {
      include: ['react', 'react-dom/client', 'remotion', '@remotion/player', '@remotion/media', '@remotion/fonts', 'zod'],
    },
  });
  return {handler: vite.middlewares, close: () => vite.close()};
}
