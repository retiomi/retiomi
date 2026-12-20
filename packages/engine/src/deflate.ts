// Today's dollars = future dollars / deflator (Decision 37). Both deflators are plain compounding from the start
// year; the lived one runs beside the general one so the UI can show either, never instead of the future figure.

export function toToday(future: number, deflator: number): number {
  return future / deflator;
}

/** The amount removed by converting a future figure to today's dollars (the attribution's final line). */
export function deflationAmount(future: number, deflator: number): number {
  return future - future / deflator;
}
