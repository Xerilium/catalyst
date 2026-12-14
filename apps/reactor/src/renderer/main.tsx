import './shell.css';
import { boot } from './boot';
import { loadFonts } from './fonts';
import { httpHost } from './host';

void loadFonts();
void boot(document.getElementById('root')!, httpHost());
