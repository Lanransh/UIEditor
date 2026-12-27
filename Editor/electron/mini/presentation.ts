import type { UIDocument } from '../../src/shared/uiDocument';

export interface Presentation { view: string; source: string }

export function makePresentation(document: UIDocument, view: string): Presentation {
  if (!/^[A-Za-z][A-Za-z0-9_]*View$/.test(view) || view === 'CUIView') throw Error('Mini View 类名无效');
  return { view, source: viewSource(document) };
}

export function viewSource(document: UIDocument) {
  return `-- UIEditor View
local view = (function()
${document.scripts.source}
end)()
view.ScreenGuiName = ${JSON.stringify(document.name)}
return view
`;
}
