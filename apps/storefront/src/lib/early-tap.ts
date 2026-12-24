/**
 * Taps and choices made before React is ready (issue 1827): React does not answer those, on a
 * slow phone the first two seconds of a page. EARLY_TAP_SCRIPT runs with the first HTML and keeps
 * the last one in `window.__early`; a click anywhere else, leaving the page, or ten seconds
 * drop it. Enter and Space on a button are clicks too.
 *
 * - `data-early="submit"` on a GET form: a changed select or checkbox submits the form, which is
 *   a plain page load until React is ready.
 * - `data-early="tap"` on a button: useEarlyTap answers the tap as soon as the button is ready.
 *
 * Where React does answer, its handler calls `answered()` first, so nothing happens twice.
 * Listens on the window in the capture phase: React stops events it cannot answer yet.
 */
export const EARLY_TAP_SCRIPT =
  `(function(w){var d;` +
  `w.addEventListener("click",function(e){clearTimeout(d);d=setTimeout(function(){w.__early=null},1e4);w.__early=e.target.closest&&e.target.closest('[data-early="tap"]')},true);` +
  `w.addEventListener("change",function(e){var t=e.target,f=t.form;` +
  `if(!f||f.getAttribute("data-early")!=="submit"||!(t.type==="checkbox"||t.tagName==="SELECT"))return;` +
  `w.__early=f;setTimeout(function(){if(w.__early===f){w.__early=null;f.requestSubmit()}})},true)` +
  `;w.addEventListener("pagehide",function(){w.__early=null})})(window)`;

type EarlyWindow = Window & { __early?: Element | null };

/**
 * React answered this tap or change itself. It answers a checkbox on `click`, before the browser's
 * `change`: its `form` is therefore no longer the script's.
 */
export function answered(form?: HTMLFormElement) {
  form?.removeAttribute("data-early");
  (window as EarlyWindow).__early = null;
}

/** Whether `el` was tapped before it was ready, and nothing else since. True only once. */
export function takeEarlyTap(el: HTMLButtonElement | null): boolean {
  if (!el || (window as EarlyWindow).__early !== el) return false;
  answered();
  return el.isConnected && !el.disabled;
}
