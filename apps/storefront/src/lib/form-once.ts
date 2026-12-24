// A form that the browser sends itself, before React is ready, can be sent twice by two quick taps
// (issue 1832). This script gives such a send the id of the page view, so the server can tell a
// repeat (lib/once.ts). The id is made in the visitor's browser and never in the HTML, which is
// cached and the same for everybody. It is added to what is sent, not to the page, so the browser
// has no old value to restore; a page shown again (back, forward) gets a new one.
//
// A send that React answers carries no id: its button is busy while an add runs, so a second add
// there is always meant. React calls preventDefault before it reads the form.

/** The form field, also the attribute (`data-once`) of the forms that get it. */
export const ONCE_FIELD = "once";

/** Inline in <body> (app/[locale]/layout.tsx); static text, like all inline scripts here. */
export const FORM_ONCE_SCRIPT =
  `(function(w){var id,s;` +
  `w.addEventListener("pageshow",n);` +
  `function n(){id="";crypto.getRandomValues(new Uint8Array(16)).forEach(function(b){id+=(b+256).toString(16).slice(1)})}n();` +
  `w.addEventListener("submit",function(e){s=e},true);` +
  `w.addEventListener("formdata",function(e){` +
  `if(s&&s.target===e.target&&!s.defaultPrevented&&e.target.hasAttribute("data-once"))e.formData.set("${ONCE_FIELD}",id);s=null},true)` +
  `})(window)`;
