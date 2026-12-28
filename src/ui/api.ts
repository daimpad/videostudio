import type {
  ApiError,
  AssetList,
  BundleResponse,
  InputFile,
  JobState,
  MontageResponse,
  MontageSaveRequest,
  MontageSourceBundle,
  MontageSummary,
  ProjectBundle,
  ProjectSummary,
  RenderRequest,
  StudioStatus,
} from '../shared/api';
import type {Design} from '../shared/design';
import type {Edit} from '../shared/edit';
import type {LibraryApproval, LibraryNoteChange, LibraryNotes, LibraryResponse, NewLibraryNote} from '../shared/library';
import type {SyncState} from '../shared/librarySync';
import type {EditChoices, EditRequest, EditResponse, EpisodeEdit, PreviewRequest, ScenePreview} from '../shared/libraryEdit';

/** Zugriff der Oberfläche auf den Server des Studios. Jede Antwort ist bereits geprüft, Fehler tragen die Meldung des Servers. */

export class ApiFailure extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'ApiFailure';
  }
}

/** Kennzeichnet Anfragen der Oberfläche. Ohne diese Kopfzeile nimmt der Server keine Änderungen an. */
const UI_HEADER = {'X-VideoStudio': '1'};
const OFFLINE = 'Das Studio antwortet nicht. Läuft das Fenster mit dem Server noch?';

function parse(text: string): unknown {
  try {
    return text === '' ? null : JSON.parse(text);
  } catch {
    return null;
  }
}

const failure = (status: number, data: unknown) =>
  new ApiFailure(status, (data as ApiError | null)?.error ?? `Der Server antwortet mit Status ${status}.`);

async function request<T>(method: string, url: string, body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, {
      method,
      headers: body === undefined ? UI_HEADER : {...UI_HEADER, 'Content-Type': 'application/json'},
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiFailure(0, OFFLINE);
  }
  const data = parse(await response.text());
  if (!response.ok) throw failure(response.status, data);
  return data as T;
}

/** Schickt eine Datei als Datenstrom. XMLHttpRequest, weil nur es den Fortschritt des Hochladens meldet. */
function upload<T>(url: string, file: Blob, onProgress?: (percent: number) => void): Promise<T> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', url);
    xhr.setRequestHeader('X-VideoStudio', '1');
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress?.((event.loaded / event.total) * 100);
    };
    xhr.onload = () => {
      const data = parse(xhr.responseText);
      if (xhr.status >= 200 && xhr.status < 300) resolve(data as T);
      else reject(failure(xhr.status, data));
    };
    xhr.onerror = () => reject(new ApiFailure(0, OFFLINE));
    xhr.send(file);
  });
}

type Started = {job: JobState};
const project = (slug: string, rest = '') => `/api/projects/${slug}${rest}`;
const montage = (slug: string, rest = '') => `/api/montages/${slug}${rest}`;

export const api = {
  status: () => request<StudioStatus>('GET', '/api/status'),
  projects: () => request<ProjectSummary[]>('GET', '/api/projects'),
  project: (slug: string) => request<ProjectBundle>('GET', project(slug)),
  saveEdit: (slug: string, edit: Edit) => request<BundleResponse>('PUT', project(slug, '/edit'), edit),
  saveDesign: (design: Design) => request<{design: Design; archivedTo: string | null}>('PUT', '/api/design', design),
  assets: () => request<AssetList>('GET', '/api/assets'),
  uploadLogo: (file: File) => upload<{file: string; logos: string[]}>(`/api/assets/logos?name=${encodeURIComponent(file.name)}`, file),

  inputs: () => request<InputFile[]>('GET', '/api/inputs'),
  uploadVideo: (file: File, onProgress: (percent: number) => void) =>
    upload<{fileName: string; path: string; sizeBytes: number}>(`/api/uploads?name=${encodeURIComponent(file.name)}`, file, onProgress),
  importVideo: (sourcePath: string, name: string) => request<Started>('POST', '/api/projects/import', {sourcePath, name}),

  transcribe: (slug: string) => request<Started>('POST', project(slug, '/transcribe'), {}),
  analyze: (slug: string, options: {claude: boolean; retranscribe: boolean}) => request<Started>('POST', project(slug, '/analyze'), options),
  correctSentence: (slug: string, id: number, text: string) => request<BundleResponse>('PUT', project(slug, `/transcript/sentences/${id}`), {text}),
  revertSentence: (slug: string, id: number) => request<BundleResponse>('DELETE', project(slug, `/transcript/sentences/${id}`)),

  proposeCuts: (slug: string, claude: boolean) => request<Started>('POST', project(slug, '/cuts/propose'), {claude}),
  decideCuts: (slug: string, ids: string[] | 'alle', decision: 'entfernt' | 'behalten') =>
    request<BundleResponse>('POST', project(slug, '/cuts/decide'), {ids, decision}),
  setCutRange: (slug: string, id: string, startSec: number, endSec: number) =>
    request<BundleResponse>('PUT', project(slug, `/cuts/${id}`), {startSec, endSec}),
  addCut: (slug: string, cut: {startSec: number; endSec: number; reason: string}) =>
    request<BundleResponse & {id: string}>('POST', project(slug, '/cuts'), cut),
  approveCuts: (slug: string) => request<BundleResponse>('POST', project(slug, '/cuts/approve'), {}),

  render: (slug: string, options: RenderRequest) => request<Started>('POST', project(slug, '/render'), options),
  /** Prüft ein fertiges Video (erneut). Der Name muss einer der fertigen Exporte des Projekts sein. */
  checkQuality: (slug: string, fileName: string) => request<Started>('POST', project(slug, '/qc'), {fileName}),
  openFolder: (slug: string, target: 'output' | 'entwuerfe' | 'projekt') => request<{opened: string}>('POST', project(slug, '/open-folder'), {target}),

  montages: () => request<MontageSummary[]>('GET', '/api/montages'),
  createMontage: (name: string) => request<MontageResponse>('POST', '/api/montages', {name}),
  montage: (slug: string) => request<MontageResponse>('GET', montage(slug)),
  /** Speichert den Inhalt der Schnittliste. `base` nennt den Stand, auf dem die Änderung beruht. */
  saveMontage: (slug: string, body: MontageSaveRequest) => request<MontageResponse>('PUT', montage(slug, '/list'), body),
  /** Gibt den Stand frei, den die Oberfläche zeigt. Löst nur der Nutzer aus. */
  approveMontage: (slug: string, fingerprint: string) => request<MontageResponse & {archivedTo: string}>('POST', montage(slug, '/approve'), {fingerprint}),
  uploadMaterial: (slug: string, file: File, onProgress: (percent: number) => void) =>
    upload<MontageResponse & {file: string; copied: boolean}>(montage(slug, `/material?name=${encodeURIComponent(file.name)}`), file, onProgress),
  /** Arbeitskopie und Transkript eines Clip-Projekts, um Ausschnitte daraus zu wählen. */
  montageSource: (projectSlug: string) => request<MontageSourceBundle>('GET', `/api/montage-sources/${projectSlug}`),
  renderMontage: (slug: string, quality: 'entwurf' | 'final') => request<Started>('POST', montage(slug, '/render'), {quality}),
  checkMontageQuality: (slug: string, fileName: string) => request<Started>('POST', montage(slug, '/qc'), {fileName}),
  openMontageFolder: (slug: string, target: 'output' | 'entwuerfe' | 'projekt') => request<{opened: string}>('POST', montage(slug, '/open-folder'), {target}),

  library: () => request<LibraryResponse>('GET', '/api/library'),
  saveLibraryFolder: (folder: string) => request<LibraryResponse>('PUT', '/api/library/folder', {folder}),
  /** `episode` null: alle Folgen. `again`: auch Bilder, die zum Stand der Szene passen. */
  renderLibraryImages: (episode: string | null, again: boolean) => request<Started>('POST', '/api/library/images', {episode, again}),
  addLibraryNote: (note: NewLibraryNote) => request<{notes: LibraryNotes}>('POST', '/api/library/notes', note),
  changeLibraryNote: (number: number, change: LibraryNoteChange) => request<{notes: LibraryNotes}>('PATCH', `/api/library/notes/${number}`, change),
  removeLibraryNote: (number: number) => request<{notes: LibraryNotes}>('DELETE', `/api/library/notes/${number}`),
  approveScene: (approval: LibraryApproval) => request<{notes: LibraryNotes}>('PUT', '/api/library/approval', approval),

  episodeEdit: (episode: string) => request<EpisodeEdit>('GET', `/api/library/edit?${new URLSearchParams({episode})}`),
  editChoices: () => request<EditChoices>('GET', '/api/library/edit/choices'),
  /** Ändert eine Szene und speichert sie sofort. */
  editScene: (change: EditRequest) => request<EditResponse>('POST', '/api/library/edit', change),
  undoEdit: (episode: string) => request<EditResponse>('POST', '/api/library/edit/undo', {episode}),
  previewScene: (body: PreviewRequest) => request<ScenePreview>('POST', '/api/library/edit/preview', body),
  renderFilm: (episode: string, draft: boolean) => request<Started>('POST', '/api/library/film', {episode, draft}),
  syncState: () => request<SyncState>('GET', '/api/library/sync'),
  saveChanges: () => request<Started>('POST', '/api/library/sync/save', {}),
  updateStudio: () => request<Started>('POST', '/api/library/sync/update', {}),
  playScene: (episode: string, scene: string) => request<Started>('POST', '/api/library/play', {episode, scene}),
  checkRules: (episode: string) => request<Started>('POST', '/api/library/edit/check', {episode}),

  /** Adresse der Seite, die ein Erscheinungsbild einstellt. */
  brandPage: () => request<{url: string}>('GET', '/api/brand/page'),

  jobs: () => request<{current: JobState | null; recent: JobState[]}>('GET', '/api/jobs'),
  job: (id: string) => request<Started>('GET', `/api/jobs/${id}`),
  cancelJob: (id: string) => request<Started>('POST', `/api/jobs/${id}/cancel`),
};
