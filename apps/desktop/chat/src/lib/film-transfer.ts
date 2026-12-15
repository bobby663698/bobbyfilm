/**
 * BobbyFilm's things carried into the composer, dropped or pasted: what BobbyFilm drags out (FILM_REF_TYPE, a JSON array
 * of references) and a file dragged from its media pane (RESOURCE_DRAG_TYPE), which becomes a reference to that file.
 */
import { FILM_REF_TYPE } from 'bobbyfilm/editor-ui/lib/host.ts';
import { RESOURCE_DRAG_TYPE, readResourceDragData } from 'bobbyfilm/editor-ui/lib/resource-drag.ts';
import { plainReference, readReference } from 'bobbyfilm/editor-ui/lib/references.ts';
import type { Reference } from '@/app-bridge';

/** Whether a drag or a paste carries BobbyFilm's things (a drag shows only its types until the drop). */
export function transferHasBobbyFilmRefs(data: Pick<DataTransfer, 'types'>): boolean {
  const types = [...data.types];
  return types.includes(FILM_REF_TYPE) || types.includes(RESOURCE_DRAG_TYPE);
}

/**
 * The references a drop or a paste carries, none when it carries none. The data comes from outside the chat and may
 * not be what BobbyFilm put there: anything not shaped as a reference is left out (lib/references readReference). A file
 * dragged from the media pane without them is a plain reference to that file, which BobbyFilm describes when it is sent.
 */
export function bobbyfilmRefsFromTransfer(data: Pick<DataTransfer, 'getData' | 'types'>): Reference[] {
  const types = [...data.types];
  if (types.includes(FILM_REF_TYPE)) {
    try {
      const list: unknown = JSON.parse(data.getData(FILM_REF_TYPE));
      return (Array.isArray(list) ? list : [list]).flatMap((value) => {
        const owner = value && typeof value === 'object' && typeof (value as { owner?: unknown }).owner === 'string' ? (value as { owner: string }).owner : '';
        const read = readReference(value, owner);
        return 'reference' in read ? [read.reference] : [];
      });
    } catch {
      return [];
    }
  }
  const file = types.includes(RESOURCE_DRAG_TYPE) ? readResourceDragData(data) : null;
  // Paths from other roots require the same-window resolver in the chat's drop handler.
  const reference = file && !file.saved && !file.fromProject ? plainReference(file.path) : null;
  return reference ? [reference] : [];
}
