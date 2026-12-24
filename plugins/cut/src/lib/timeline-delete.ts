/**
 * Deleting a timeline tab (CUT01): "Don't ask again" is remembered per project, and never hides a confirmation when
 * other timelines nest this one or when it is the project's main timeline (deleting it swaps the main film's folder).
 */
export const deleteAskKey = (projectId: string) => `bobbyfilm.cut.timelines.deleteAsk:${projectId}`;

export function mustConfirmDelete(opts: { askAgain: boolean; isMain: boolean; holders: readonly string[] }): boolean {
  return opts.askAgain || opts.isMain || opts.holders.length > 0;
}
