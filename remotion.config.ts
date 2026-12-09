/**
 * Gilt nur für die Remotion-Kommandozeile und das Studio (npm run studio).
 * Der spätere Export über die Node-Schnittstelle bekommt seine Einstellungen direkt im Code.
 * Alle Optionen: https://remotion.dev/docs/config
 */
import {Config} from '@remotion/cli/config';

Config.setVideoImageFormat('jpeg');
// Schriften und Logos liegen in assets/ und sind in der Komposition über staticFile() erreichbar.
Config.setPublicDir('assets');
// Grundregel des Studios: Vorhandene Ausgaben werden nie stillschweigend überschrieben.
Config.setOverwriteOutput(false);
