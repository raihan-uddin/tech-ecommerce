// Shopper dark mode (issue 360), only for shops that switched it on in Theme & Layout.
// The page is served with data-appearance="system" (dark follows the device, no script needed).
// A shopper's own choice is kept in the browser and never sent to the server, so cached pages
// stay the same for everyone.

/** Where the choice is kept. */
export const APPEARANCE_KEY = "tn_appearance";
/** Marks the switch buttons (components/shell/AppearanceSwitch.tsx). */
export const APPEARANCE_SWITCH = "data-appearance-switch";

/**
 * Inline script, first in <body>, so it runs before anything is painted: a saved choice replaces
 * "system" on <html> (only the two known values are ever written), and the switch buttons work
 * without any other JavaScript. Shops without dark mode get neither this script nor the buttons.
 */
export const APPEARANCE_SCRIPT = `(function(){
var r=document.documentElement,m=matchMedia("(prefers-color-scheme: dark)");
try{var a=localStorage.getItem("${APPEARANCE_KEY}");if(a==="dark"||a==="light")r.dataset.appearance=a}catch(e){}
function dark(){var a=r.dataset.appearance;return a==="dark"||(a==="system"&&m.matches)}
function sync(){document.querySelectorAll("[${APPEARANCE_SWITCH}]").forEach(function(b){b.setAttribute("aria-checked",String(dark()))})}
document.addEventListener("click",function(e){
if(!e.target.closest("[${APPEARANCE_SWITCH}]"))return;
var n=dark()?"light":"dark";r.dataset.appearance=n;
try{localStorage.setItem("${APPEARANCE_KEY}",n)}catch(e){}
sync()});
m.addEventListener("change",sync);
document.addEventListener("DOMContentLoaded",sync)})()`.replace(/\n/g, "");
