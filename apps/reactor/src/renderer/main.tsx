import './shell.css';
import { boot } from './boot';
import { httpHost } from './host';

void boot(document.getElementById('root')!, httpHost());
