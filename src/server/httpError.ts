/** Ein Fehler, den die Oberfläche als Meldung mit passendem HTTP-Status bekommt. */
export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'HttpError';
  }
}
