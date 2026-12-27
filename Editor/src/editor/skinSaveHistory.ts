import type { UIDocument, SkinDraft } from '../shared/uiDocument';
import type { useEditorHistory } from '../history/useEditorHistory';

// A saved skin becomes the new baseline for every existing undo/redo snapshot.
// Undoing a new binding never deletes a shared file implicitly.
export function rebaseSkins(previous: SkinDraft[], saved: SkinDraft[], documentId: string) {
  const versions = new Map(saved.map(d => [d.skin.id, d]));
  const originals = new Map(previous.map(d => [d.skin.id, d]));
  return (snapshot: UIDocument) => {
    const { skinDrafts = [], ...ui } = snapshot;
    ui.id = documentId;
    const drafts = new Map(skinDrafts.map(d => [d.skin.id, d]));
    for (const [id, disk] of versions) {
      const old = drafts.get(id) ?? originals.get(id);
      if (!old || (disk.removed && old.removed) ||
          (!disk.removed && !old.removed && JSON.stringify(old.skin) === JSON.stringify(disk.skin))) {
        drafts.delete(id);
      } else {
        drafts.set(id, { ...old, base: disk.removed ? null : disk.base });
      }
    }
    return drafts.size ? { ...ui, skinDrafts: [...drafts.values()] } : ui;
  };
}

export async function skinSaveHistory(doc: UIDocument, history: ReturnType<typeof useEditorHistory<UIDocument>>) {
  if (!doc.skinDrafts?.length) return;
  const library = await window.imageAssets.skins();
  if (!library.ok) throw Error(library.error);
  const saved = await Promise.all(doc.skinDrafts.map(async draft => {
    const bytes = new TextEncoder().encode(JSON.stringify(draft.skin, null, 2) + '\n');
    const hash = await crypto.subtle.digest('SHA-256', bytes);
    const base = Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
    return { ...draft, base };
  }));
  return (result: UIDocument) => {
    history.mapSnapshots(rebaseSkins(library.value.entries, saved, result.id));
    history.refreshResources(() => result);
  };
}
