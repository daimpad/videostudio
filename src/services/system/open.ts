import {ProcessError, run} from '../exec';

/** Öffnet einen Ordner im Dateimanager des Betriebssystems. */
export async function openFolder(dir: string): Promise<void> {
  if (process.platform === 'win32') {
    try {
      await run('explorer.exe', [dir]);
    } catch (error) {
      // Der Explorer meldet auch dann Code 1, wenn er das Fenster geöffnet hat.
      if (!(error instanceof ProcessError) || error.code !== 1) throw error;
    }
    return;
  }
  await run(process.platform === 'darwin' ? 'open' : 'xdg-open', [dir]);
}

/** Öffnet eine Adresse im Standardbrowser. */
export async function openInBrowser(url: string): Promise<void> {
  if (process.platform === 'win32') {
    await run('rundll32', ['url.dll,FileProtocolHandler', url]);
    return;
  }
  await run(process.platform === 'darwin' ? 'open' : 'xdg-open', [url]);
}
