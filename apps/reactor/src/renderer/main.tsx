import '@fontsource-variable/inter';
import '@fontsource-variable/jetbrains-mono';
import { createRoot } from 'react-dom/client';
import { QueuePage } from '@xerilium/catalyst-ui';
import { httpHost } from './host';

createRoot(document.getElementById('root')!).render(<QueuePage host={httpHost()} />);
