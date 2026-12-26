import { createRoot } from 'react-dom/client';
import { AutomationPreview } from './editor/AutomationPreview';
import { PlayPreview } from './editor/PlayPreview';
import { App } from './App';
import './styles.css';

const query = new URLSearchParams(location.search);
createRoot(document.getElementById('root')!).render(query.get('uiePlay') === '1' ? <PlayPreview /> : query.get('uiePreview') === '1' ? <AutomationPreview /> : <App />);
