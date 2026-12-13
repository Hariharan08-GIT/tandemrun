/** Model names go onto a command line: letters, digits and . _ - : / only, never a leading dash. */
export const MODEL_RE_SOURCE = '^[A-Za-z0-9][A-Za-z0-9._:\\/-]{0,80}$';
export const MODEL_RE = new RegExp(MODEL_RE_SOURCE);
