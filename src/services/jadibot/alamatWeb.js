/** Alamat web untuk dibagikan: dari pengaturan, atau alamat HTTPS terakhir yang dipakai owner masuk. */
import config from '../../../config.js';
import db from '../../db.js';
import { runInScope } from '../scope.js';

export const URL_KEY = 'jadibot.webUrl';
export const webUrl = () => config.jadibot.web.url || runInScope(null, () => db.getSetting(URL_KEY)) || '';
