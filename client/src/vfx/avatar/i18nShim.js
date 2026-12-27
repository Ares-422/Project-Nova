// Shim for `react-i18next` in the offline vanilla runtime.
//
// The reference uses i18n only to label the placement guides in the creator
// debug UI. In this client a neutral word function suffices, returning the last
// key segment in a readable form.

function label(key) {
  const last = String(key).split('.').pop() ?? String(key);
  const spaced = last.replace(/([a-z0-9])([A-Z])/g, '$1 $2');
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

const t = (key) => label(key);

export function getI18n() {
  return {
    exists: () => false,
    t,
    getFixedT: () => t,
    resolvedLanguage: 'en',
    language: 'en',
  };
}
